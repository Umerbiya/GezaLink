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

/**
 * The key a confirmed video is served from: the upload key with a random suffix (`videos/{id}/{base}.mp4` →
 * `videos/{id}/{base}-{8 hex}.mp4`). A presigned PUT is valid for five minutes whatever happens in them, and a client that
 * uploaded a good file could PUT another over it after the server had validated the first. So `confirm` COPIES the upload to this
 * key, validates the copy and points the row at it: no URL was ever signed for it, so nothing can change it afterwards. The poster
 * follows the new base name (`posterKeyForVideo`).
 */
export function confirmedVideoKey(uploadKey: string, suffix: string = crypto.randomUUID().replace(/-/g, '').slice(0, 8)): string {
  return uploadKey.replace(/\.(mp4|webm|mov)$/i, (ext) => `-${suffix}${ext}`);
}

/**
 * How long after its slot was requested a video's poster may still be uploaded or replaced. The poster is an image that is shown
 * on the listing page and has no review of its own, so it can only change while the video is still waiting for review or was just
 * confirmed (the app uploads it straight after the video); once the video has been released the poster is final.
 */
export const VIDEO_POSTER_WINDOW_MS = 2 * 60 * 60 * 1000;
