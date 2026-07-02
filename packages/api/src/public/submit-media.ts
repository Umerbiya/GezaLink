'use server';

import { getSupabaseAdmin } from '../supabase-admin';
import { isAllowedImageMimeType } from '../sanitize';

export type Result<T = void> = { data?: T; error?: string };

const BUCKET_NAME = 'media';
const MAX_BYTES = 5 * 1024 * 1024; // 5MB

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

/**
 * Uploads a single file for the public "List Your Property" (/submit) flow.
 *
 * This flow runs before a listing (or even a profile) exists and may be used by
 * unauthenticated guests, so it uploads server-side via the service-role client
 * rather than issuing a client signed-upload URL. It returns the Supabase
 * Storage object *path* (not a public URL) — the same convention used by
 * `owner-media.ts`, so the watermark pipeline and image CDN can process it.
 *
 * `kind`:
 *  - 'photo'    → public listing image (image mime types only)
 *  - 'document' → ownership proof (image mime types or PDF), stored under a
 *                 non-public path so it is never surfaced in the gallery.
 */
export async function uploadPublicSubmissionFile(formData: FormData): Promise<Result<{ path: string }>> {
  const file = formData.get('file');
  const kind = (formData.get('kind') as string) === 'document' ? 'document' : 'photo';

  if (!(file instanceof File)) return { error: 'NO_FILE' };
  if (file.size === 0) return { error: 'EMPTY_FILE' };
  if (file.size > MAX_BYTES) return { error: 'FILE_TOO_LARGE' };

  const mime = file.type;
  const isImage = isAllowedImageMimeType(mime);
  const isPdf = mime === 'application/pdf';

  if (kind === 'photo' && !isImage) return { error: 'INVALID_FILE_TYPE' };
  if (kind === 'document' && !isImage && !isPdf) return { error: 'INVALID_FILE_TYPE' };

  const ext = EXT_BY_MIME[mime] ?? 'bin';
  const folder = kind === 'document' ? 'submissions/documents' : 'submissions/photos';
  const path = `${folder}/${crypto.randomUUID()}.${ext}`;

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const { error } = await getSupabaseAdmin().storage
      .from(BUCKET_NAME)
      .upload(path, buffer, { contentType: mime });

    if (error) {
      console.error('Public submission upload error:', error);
      return { error: 'STORAGE_ERROR' };
    }

    return { data: { path } };
  } catch (err) {
    console.error('Public submission upload failed:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
