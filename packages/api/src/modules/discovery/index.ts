/**
 * `discovery` — public surface.
 *
 * Re-export only what other modules may call.
 */

// S4.5: ranking (the Premium strip, Featured, the organic orders and the page cursor).
export {
  DEFAULT_SORT,
  MAX_CURSOR_LENGTH,
  MAX_PREMIUM_CANDIDATES,
  decodeCursor,
  encodeCursor,
  featuredKey,
  hourBucket,
  liveBoost,
  organicOrderBy,
  pickFeatured,
  pickPremium,
  rotate,
  rotationPeriodHours,
  searchKey,
  splitPremiumStrip,
} from './ranking';
export type { FeaturedScope, PageCursor, RotationOptions, SearchSort } from './ranking';
