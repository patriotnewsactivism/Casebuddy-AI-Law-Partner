import { AuthError, requireFirmMember, restrictiveCors } from '../_shared/auth';
import { INTAKE_DOCUMENT_BUCKET, intakeServiceClient } from './_shared';

export const config = { runtime: 'edge' };

/**
 * Staff-only, 60-second signed URL for a document a client uploaded to their
 * intake. Mirrors the recording playback custody checks: the caller must be a
 * firm member, the intake must belong to that firm, and the storage path must
 * sit under this firm/intake prefix.
 */

const asString = (value: unknown, max = 1000): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...restrictiveCors(req), 'Content-Type': 'application/json; charset=utf-8' },
  });

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: restrictiveCors(req) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);

  let user;
  try {
    user = await requireFirmMember(req);
  } catch (error) {
    const status = error instanceof AuthError ? error.status : 401;
    return json(req, { error: error instanceof Error ? error.message : 'Unauthorized.' }, status);
  }

  let body: any;
  try { body = await req.json(); } catch { return json(req, { error: 'Invalid JSON body.' }, 400); }
  const intakeId = asString(body?.intakeId, 64);
  const path = asString(body?.path, 500);
  if (!intakeId || !path) return json(req, { error: 'intakeId and path are required.' }, 400);

  const supabase = intakeServiceClient();
  const { data: intake, error } = await supabase
    .from('intake_cases')
    .select('id, firm_id')
    .eq('id', intakeId)
    .eq('firm_id', user.firmId!)
    .maybeSingle();

  if (error || !intake) return json(req, { error: 'Document not available.' }, 404);

  const expectedPrefix = `${user.firmId}/${intakeId}/documents/`;
  if (!path.startsWith(expectedPrefix) || path.includes('..')) {
    return json(req, { error: 'Document custody validation failed.' }, 403);
  }

  const { data, error: signError } = await supabase.storage
    .from(INTAKE_DOCUMENT_BUCKET)
    .createSignedUrl(path, 60);

  if (signError || !data?.signedUrl) return json(req, { error: 'Could not authorize the download.' }, 503);
  return json(req, { signedUrl: data.signedUrl, expiresIn: 60 });
}
