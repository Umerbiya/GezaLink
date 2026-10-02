/**
 * Pure object-key helpers — no SDK, no env, no `server-only`.
 *
 * Split out of `../storage.ts` so it can be imported from anywhere: a client
 * component, the Fastify service, a test, or (by copy, since the Expo apps are
 * not workspace members) the mobile apps. `../storage.ts` re-exports
 * `splitStoragePath` so its existing importers are unaffected.
 */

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
 * The poster key for a video key.
 *
 * `videos/{id}/{base}.mp4` → `listings/{id}/{base}.jpg`. The convention is
 * documented in `docs/r2-migration-runbook.md` ("Video poster thumbnails"): a
 * poster has **no `listing_media` row**, and both the gallery and the presign
 * endpoint derive it by this swap. Deriving it server-side is what stops a client
 * presigning an arbitrary object under `listings/`.
 */
export function posterKeyForVideo(videoKey: string): string {
  return videoKey.replace(/^videos\//, 'listings/').replace(/\.(mp4|webm|mov)$/i, '.jpg');
}

/**
 * Is this key a video poster — i.e. a `listings/**.jpg` whose base name matches a
 * `videos/**` object?
 *
 * The runbook flags this as a trap for any R2-side reconcile: posters have no
 * database row, so a reconcile that reaps "orphans" by comparing R2 against
 * `listing_media` will delete every poster unless it knows to treat them as
 * referenced. `cron/media-reconcile.ts` uses this.
 */
export function isPosterKeyFor(key: string, videoKeys: Iterable<string>): boolean {
  if (!/^listings\/.+\.jpg$/i.test(key)) return false;
  for (const videoKey of videoKeys) {
    if (posterKeyForVideo(videoKey) === key) return true;
  }
  return false;
}
