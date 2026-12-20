/**
 * `SearchQuery`: the one filter shape of the smart search (web, app, the REST contracts and the saved-search alerts).
 *
 * It is the portal's `SearchFilters` (snake_case, the URL's own keys) plus what the smart search adds: the location hierarchy
 * (`city_id` > `sub_city_id` > `neighborhood`), at-least bed and bath counts, verified listers only, a map viewport and `literal`
 * (search the words as typed, with no interpretation). Pure types and constants: no zod here, so the api-client copy can be the same
 * file (`schema.ts` holds the validation).
 */

export const SEARCH_PROPERTY_TYPES = ['house', 'apartment', 'condo', 'commercial', 'land'] as const;
export const SEARCH_PURPOSES = ['sale', 'rent'] as const;
/** `relevance` is the web's name for Recommended (the default); the app says `recommended`, read as the same sort. */
export const SEARCH_SORTS = ['relevance', 'newest', 'price_asc', 'price_desc'] as const;
export const AMENITY_KEYS = [
  'has_parking',
  'has_generator',
  'has_water_tank',
  'has_elevator',
  'has_security_guard',
  'has_balcony_terrace',
] as const;

export type SearchPropertyType = (typeof SEARCH_PROPERTY_TYPES)[number];
export type SearchPurpose = (typeof SEARCH_PURPOSES)[number];
export type SearchSort = (typeof SEARCH_SORTS)[number];
export type AmenityKey = (typeof AMENITY_KEYS)[number];

export interface LatLng {
  lat: number;
  lng: number;
}

export interface SearchBounds {
  sw: LatLng;
  ne: LatLng;
}

export interface SearchQuery {
  q?: string;
  /** Search the words exactly as typed: no beds, price or type are read out of them. */
  literal?: boolean;
  purpose?: SearchPurpose;
  property_type?: SearchPropertyType[];
  city_id?: string;
  sub_city_id?: string;
  /** A neighborhood name as listers write it ("Bole Bulbula", "CMC"); matched on the normalized form. */
  neighborhood?: string;
  min_price?: number;
  max_price?: number;
  /** 1 to 3 is an exact count and 4 means "4 or more" (the web's Beds control). */
  bedrooms?: number;
  bathrooms?: number;
  /** At least this many (the app's control, and "2+ bed" typed in the box). */
  min_bedrooms?: number;
  min_bathrooms?: number;
  min_area?: number;
  max_area?: number;
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  is_furnished?: boolean;
  /** Only listings whose lister holds a Verified Owner or Verified Agency badge (the cards' own derivation). */
  verified_only?: boolean;
  bbox?: SearchBounds;
  sort?: SearchSort;
}

/** Limits every surface applies: the box takes 200 characters and the search reads its first eight words. */
export const SEARCH_LIMITS = {
  queryMaxLength: 200,
  queryMaxWords: 8,
  suggestMinChars: 2,
  suggestMaxLength: 100,
  pageSize: 24,
  /** The most listings one page of a feed may carry, whatever the client asks. */
  pageSizeMax: 48,
  maxOffset: 5000,
  mapPinCap: 300,
} as const;

/**
 * How many listings the first page of a feed carries, per client: a screenful or three, so the first paint is quick and the next page is
 * fetched while the visitor reads. Later pages are the same size. Both are within `SEARCH_LIMITS.pageSizeMax`.
 */
export const FEED_PAGE_SIZE = { web: 12, mobile: 10 } as const;

/** A page size a client asked for, read leniently: anything that is not a whole number of at least 1 is the default; more than the max is the max. */
export function clampPageSize(value: unknown, fallback: number = SEARCH_LIMITS.pageSize): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, SEARCH_LIMITS.pageSizeMax);
}

/** The filters a person set, for the "Filters (n)" badge: free text, sort and the viewport are not filters. */
export function countSearchFilters(f: SearchQuery): number {
  let n = 0;
  if (f.purpose) n += 1;
  if (f.property_type?.length) n += 1;
  if (f.city_id || f.sub_city_id || f.neighborhood) n += 1;
  if (f.min_price != null || f.max_price != null) n += 1;
  if (f.bedrooms != null || f.min_bedrooms != null) n += 1;
  if (f.bathrooms != null || f.min_bathrooms != null) n += 1;
  if (f.min_area != null || f.max_area != null) n += 1;
  for (const key of AMENITY_KEYS) if (f[key]) n += 1;
  if (f.is_furnished) n += 1;
  if (f.verified_only) n += 1;
  return n;
}

/** Drop every key whose value is undefined, null, '' or an empty list, so two equal searches serialize equally. */
export function compactSearchQuery(f: SearchQuery): SearchQuery {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out as SearchQuery;
}
