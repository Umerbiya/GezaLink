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

// Smart search (flag `v2_smart_search`; docs/architecture/search.md).
export {
  decodeSmartCursor,
  encodeSmartCursor,
  interpretQuery,
  loadPins,
  PostgresSearchEngine,
  smartCount,
  smartMap,
  smartSearchPage,
  toSqlParams,
} from './search';
export type {
  MapPinRow,
  SearchDb as SmartSearchDb,
  SearchEngine,
  SearchInterpretation,
  SmartCursor,
  SmartMapResult,
  SmartSearchOptions,
  SmartCountOptions,
  SmartSearchPage,
  SqlSearchParams,
} from './search';
export { suggest, type Suggestion, type SuggestResult } from './suggest';
export { assertSmartSearchOn, countMatches, search, searchMap, SMART_SEARCH_FLAG, suggest as suggestContract } from './service';
