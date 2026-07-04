import 'server-only';

import { getSupabaseAdmin } from './supabase-admin';

// Single bucket for all listing media, ownership/identity documents, legal docs,
// and watermarked derivatives. Object paths are stored raw in the DB
// (e.g. `media/<listingId>/<uuid>.jpg`, `submissions/documents/<uuid>.pdf`).
export const MEDIA_BUCKET = 'media';

/**
 * Splits a storage object path into its parent folder and file name.
 * `media/abc/def.jpg` → `{ folder: 'media/abc', fileName: 'def.jpg' }`.
 */
export function splitStoragePath(path: string): { folder: string; fileName: string } {
  const slash = path.lastIndexOf('/');
  if (slash === -1) return { folder: '', fileName: path };
  return { folder: path.slice(0, slash), fileName: path.slice(slash + 1) };
}

/**
 * Confirms a storage object exists without downloading it.
 *
 * Supabase Storage has no cheap HEAD/exists primitive, so we `list()` the parent
 * folder filtered by the file name and check for an exact match (the `search`
 * filter is a substring match, so the exact-name check is required).
 *
 * Fail-closed: any storage error returns `false`. Callers gating an approval or
 * verification MUST treat "cannot confirm present" as "not present" — a broken
 * `storage_url` on an ownership document is a legal-integrity issue (§6.4).
 */
export async function storageObjectExists(path: string, bucket = MEDIA_BUCKET): Promise<boolean> {
  const { folder, fileName } = splitStoragePath(path);
  const { data, error } = await getSupabaseAdmin()
    .storage
    .from(bucket)
    .list(folder, { search: fileName, limit: 100 });

  if (error || !data) return false;
  return data.some((obj) => obj.name === fileName);
}
