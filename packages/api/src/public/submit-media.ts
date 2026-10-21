'use server';

import { putStorageObject } from '../storage';
import { isAllowedImageMimeType } from '../sanitize';
import { checkRateLimit, getFileUploadLimit } from './rate-limit';

export type Result<T = void> = { data?: T; error?: string };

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
 * unauthenticated guests, so it uploads server-side with our own credentials
 * rather than issuing a client signed-upload URL. It returns the object *key*
 * (not a URL) — the same convention used by `owner-media.ts`, so the watermark
 * pipeline and image CDN can process it.
 *
 * `kind` decides **which bucket** the file lands in, and that is now a real
 * boundary rather than a naming convention:
 *
 *  - 'photo'    → `submissions/photos/` — on the public allow-list, served by the
 *                 CDN, because these become the listing's gallery images.
 *  - 'document' → `submissions/documents/` — the ownership proof. NOT on the
 *                 allow-list, so it goes to the private bucket and is only
 *                 readable through an expiring presigned URL.
 *
 * Before Phase 4 both went to the one Supabase `media` bucket and the comment
 * below claimed the document path was "non-public". It was not: the same bucket is
 * now fronted by a CDN custom domain whose cache rules explicitly cover
 * `/submissions/*`. Anyone with the key could have read an ownership proof. The
 * prefix split in `../storage.ts` is what makes the old comment true.
 */
// permissions: n/a — open to guests by design (the public submission form has no account); rate limited, size and MIME checked, and keys are minted here under submissions/
export async function uploadPublicSubmissionFile(formData: FormData): Promise<Result<{ path: string }>> {
  // Anonymous callers are keyed by IP (`checkRateLimit` falls back to it): without a limit this
  // was an unauthenticated write to the object store, 5 MB at a time.
  try {
    await checkRateLimit(getFileUploadLimit());
  } catch {
    return { error: 'RATE_LIMIT_EXCEEDED' };
  }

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
    await putStorageObject(path, buffer, mime);
    return { data: { path } };
  } catch (err) {
    console.error('Public submission upload failed:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
