import { clientIp, INTAKE_DOCUMENT_BUCKET, intakeCors, intakeServiceClient, json, resolveIntakeRoute, takeIntakeRateSlot } from './_shared';

export const config = { runtime: 'edge' };

/**
 * Public, intake-scoped document upload.
 *
 * The link Maya gives the caller (/intake/upload/:intakeId?t=<resume token>)
 * is opened by an anonymous visitor, so the browser can never read
 * intake_cases or write to storage directly — RLS denies it. The server
 * verifies the intake by its unguessable resume token and hands back a
 * single-use signed upload URL, exactly like the recording path.
 */

const MAX_FILE_BYTES = 50 * 1024 * 1024;

const EXT_FOR_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/webp': 'webp',
  'image/tiff': 'tif',
  'text/plain': 'txt',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/zip': 'zip',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
  'video/mp4': 'mp4',
};

const asString = (value: unknown, max = 1000): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

interface IntakeRow {
  id: string;
  firm_id: string;
  resume_token: string;
  intake: Record<string, unknown> | null;
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: intakeCors(req) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);
  if (!takeIntakeRateSlot(`document-upload:${clientIp(req)}`, 120)) {
    return json(req, { error: 'Too many upload requests. Please try again shortly.' }, 429);
  }

  let body: any;
  try { body = await req.json(); } catch { return json(req, { error: 'Invalid JSON body.' }, 400); }

  const action = asString(body?.action, 20) || 'authorize';
  const intakeId = asString(body?.intakeId, 64);
  const resumeToken = asString(body?.resumeToken, 128);
  const intakeToken = asString(req.headers.get('X-Intake-Token') || body?.publicToken, 128) || null;

  if (!intakeId || resumeToken.length < 16) {
    return json(req, { error: 'This upload link is incomplete. Please use the link we gave you.' }, 400);
  }

  let route;
  try { route = await resolveIntakeRoute(intakeToken); }
  catch { return json(req, { error: 'Document upload is temporarily unavailable.' }, 503); }
  if (!route) return json(req, { error: 'A valid CaseBuddy intake link is required.' }, 401);

  const supabase = intakeServiceClient();
  const { data: intake, error: intakeError } = await supabase
    .from('intake_cases')
    .select('id, firm_id, resume_token, intake')
    .eq('id', intakeId)
    .eq('resume_token', resumeToken)
    .maybeSingle();

  if (intakeError) return json(req, { error: 'Could not verify this upload link.' }, 503);
  if (!intake || String((intake as IntakeRow).firm_id) !== route.firmId) {
    return json(req, { error: 'This upload link is invalid or has expired.' }, 403);
  }

  const row = intake as IntakeRow;
  const intakeData = (row.intake && typeof row.intake === 'object' ? row.intake : {}) as Record<string, any>;
  const existing: any[] = Array.isArray(intakeData.documents) ? intakeData.documents : [];

  if (action === 'details') {
    return json(req, {
      intakeId: row.id,
      fullName: asString(intakeData.fullName, 200) || 'there',
      matterType: asString(intakeData.matterType, 200) || 'your matter',
      documents: existing,
    });
  }

  if (action === 'authorize') {
    const fileName = asString(body?.fileName, 200);
    const mimeType = asString(body?.mimeType, 120).toLowerCase();
    const size = Number(body?.size) || 0;
    if (!fileName) return json(req, { error: 'Choose a file to upload.' }, 400);
    if (size <= 0 || size > MAX_FILE_BYTES) {
      return json(req, { error: 'Files must be 50MB or smaller.' }, 413);
    }
    const ext = EXT_FOR_MIME[mimeType] || (fileName.split('.').pop() || '').toLowerCase().slice(0, 8);
    if (!ext || !/^[a-z0-9]{1,8}$/.test(ext)) {
      return json(req, { error: 'That file type is not supported. Try a PDF, photo, or Word document.' }, 415);
    }

    const path = `${route.firmId}/${row.id}/documents/${crypto.randomUUID()}.${ext}`;
    const { data: grant, error: grantError } = await supabase.storage
      .from(INTAKE_DOCUMENT_BUCKET)
      .createSignedUploadUrl(path, { upsert: false });

    if (grantError || !grant?.token) {
      console.error('[intake/document-upload] signed upload failed:', grantError?.message);
      return json(req, { error: 'Could not prepare the upload. Please try again.' }, 503);
    }

    return json(req, { bucket: INTAKE_DOCUMENT_BUCKET, path, token: grant.token });
  }

  if (action === 'record') {
    const path = asString(body?.path, 500);
    const fileName = asString(body?.fileName, 200);
    const mimeType = asString(body?.mimeType, 120).toLowerCase();
    const size = Math.max(0, Number(body?.size) || 0);
    const expectedPrefix = `${route.firmId}/${row.id}/documents/`;

    if (!path.startsWith(expectedPrefix) || path.includes('..')) {
      return json(req, { error: 'That upload does not belong to this intake.' }, 400);
    }

    const documents = [
      ...existing,
      {
        name: fileName || path.split('/').pop() || 'document',
        mimeType,
        size,
        storagePath: path,
        uploadedAt: new Date().toISOString(),
      },
    ].slice(-100);

    const { error: updateError } = await supabase
      .from('intake_cases')
      .update({
        intake: { ...intakeData, documents },
        last_activity_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .eq('firm_id', route.firmId);

    if (updateError) {
      console.error('[intake/document-upload] could not record upload:', updateError.message);
      return json(req, { error: 'The file uploaded but we could not attach it to your intake. Please call the office.' }, 503);
    }

    return json(req, { intakeId: row.id, documents });
  }

  return json(req, { error: 'Unknown upload action.' }, 400);
}
