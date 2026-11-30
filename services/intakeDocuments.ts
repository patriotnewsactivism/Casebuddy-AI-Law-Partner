import { getSession } from './authService';

/**
 * Documents a client uploaded through their intake upload link. Stored in the
 * private `case-documents` bucket; staff open them through a short-lived
 * signed URL issued by /api/intake/document-download.
 */

export interface IntakeDocument {
  name: string;
  mimeType?: string;
  size?: number;
  storagePath?: string;
  uploadedAt?: string;
}

export const requestIntakeDocumentUrl = async (
  intakeId: string,
  storagePath: string,
): Promise<string | null> => {
  const session = await getSession();
  if (!session?.access_token) return null;
  try {
    const response = await fetch('/api/intake/document-download', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ intakeId, path: storagePath }),
    });
    if (!response.ok) return null;
    const result = await response.json().catch(() => ({})) as { signedUrl?: string };
    return result.signedUrl || null;
  } catch {
    return null;
  }
};
