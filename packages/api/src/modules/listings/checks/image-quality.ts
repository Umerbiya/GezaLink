/**
 * Check `image_quality` (spec §2): every photo is at least 800 x 600 (either way round) and none is blank. `warn` only: a
 * moderator decides. A photo the media job has not analysed yet is reported as `pending`, and a listing with a pending photo
 * is a `warn` too, because "nothing wrong found" is not the same as "not looked at" and auto-publish must not mistake one
 * for the other.
 */

import type { CheckOutcome, PhotoFact } from './types';

export const MIN_LONG_SIDE = 800;
export const MIN_SHORT_SIDE = 600;

export function checkImageQuality(photos: readonly PhotoFact[]): CheckOutcome {
  const pending: string[] = [];
  const lowResolution: string[] = [];
  const blank: string[] = [];
  for (const p of photos) {
    if (!p.analyzed) {
      pending.push(p.id);
      continue;
    }
    if (p.is_blank) blank.push(p.id);
    const long = Math.max(p.width ?? 0, p.height ?? 0);
    const short = Math.min(p.width ?? 0, p.height ?? 0);
    if (long < MIN_LONG_SIDE || short < MIN_SHORT_SIDE) lowResolution.push(p.id);
  }
  if (pending.length === 0 && lowResolution.length === 0 && blank.length === 0) return { status: 'pass', details: {} };
  return {
    status: 'warn',
    details: {
      ...(lowResolution.length > 0 ? { low_resolution_media_ids: lowResolution } : {}),
      ...(blank.length > 0 ? { blank_media_ids: blank } : {}),
      ...(pending.length > 0 ? { pending_media_ids: pending } : {}),
      min_resolution: `${MIN_LONG_SIDE}x${MIN_SHORT_SIDE}`,
    },
  };
}
