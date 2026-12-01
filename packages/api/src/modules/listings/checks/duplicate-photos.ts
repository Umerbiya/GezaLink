/**
 * Check `duplicate_photos` (spec §2): the perceptual hash of each photo against the photos of OTHER owners' non-terminal
 * listings. `warn` when at least one of this listing's photos has a match, `fail` at three or more.
 *
 * `PhotoFact.matches` comes from `_photo_duplicate_counts`, which answers with a count per own photo and never names the other
 * listing: the lister must not learn where a photo was seen. (The moderator's side-by-side view, S3.3, asks for the matches
 * itself.) A photo the media job has not hashed yet cannot be compared, so it is `pending`; a listing with only pending
 * photos is a `warn` for the same reason `image_quality` is.
 */

import type { CheckOutcome, PhotoFact } from './types';

export const DUPLICATE_WARN_AT = 1;
export const DUPLICATE_FAIL_AT = 3;

export function checkDuplicatePhotos(photos: readonly PhotoFact[]): CheckOutcome {
  const matched = photos.filter((p) => p.analyzed && p.matches > 0).map((p) => p.id);
  const pending = photos.filter((p) => !p.analyzed).map((p) => p.id);
  if (matched.length >= DUPLICATE_FAIL_AT) {
    return { status: 'fail', details: { match_count: matched.length, matched_media_ids: matched, ...(pending.length ? { pending_media_ids: pending } : {}) } };
  }
  if (matched.length >= DUPLICATE_WARN_AT) {
    return { status: 'warn', details: { match_count: matched.length, matched_media_ids: matched, ...(pending.length ? { pending_media_ids: pending } : {}) } };
  }
  if (pending.length > 0) return { status: 'warn', details: { match_count: 0, pending_media_ids: pending } };
  return { status: 'pass', details: {} };
}
