/**
 * `SearchQuery` ⇄ URL query string, and the stored filter shapes ⇄ `SearchQuery`.
 *
 * The URL keys are the portal's (`?purpose=rent&property_type=apartment,condo&min_price=...`), so every address the portal has ever
 * shared still parses; the smart search adds `city_id`, `neighborhood`, `min_bedrooms`, `min_bathrooms`, `verified_only=1`, `literal=1`
 * and `bbox=south,west,north,east`. Anything malformed is dropped, never thrown: an address is user input.
 */

import {
  AMENITY_KEYS,
  compactSearchQuery,
  SEARCH_PROPERTY_TYPES,
  SEARCH_SORTS,
  type SearchBounds,
  type SearchPropertyType,
  type SearchQuery,
  type SearchSort,
} from './query';

type RawParams = URLSearchParams | Record<string, string | string[] | undefined>;

const BOOL_KEYS = [...AMENITY_KEYS, 'is_furnished', 'verified_only', 'literal'] as const;
const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function read(sp: RawParams, key: string): string | undefined {
  if (typeof URLSearchParams !== 'undefined' && sp instanceof URLSearchParams) return sp.get(key) ?? undefined;
  const v = (sp as Record<string, string | string[] | undefined>)[key];
  return Array.isArray(v) ? v[0] : v;
}

function num(v: string | undefined, max = 1e12): number | undefined {
  if (v == null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
}

function count(v: string | undefined): number | undefined {
  const n = num(v, 50);
  return n != null && Number.isInteger(n) ? n : undefined;
}

/** `south,west,north,east` (decimal degrees). A box whose south is above its north, or out of range, is no box. */
export function parseBbox(raw: string | undefined): SearchBounds | undefined {
  if (!raw) return undefined;
  const parts = raw.split(',').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p))) return undefined;
  const [south, west, north, east] = parts as [number, number, number, number];
  if (south < -90 || north > 90 || south > north || west < -180 || east > 180 || west > east) return undefined;
  return { sw: { lat: south, lng: west }, ne: { lat: north, lng: east } };
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

export function formatBbox(b: SearchBounds): string {
  return [b.sw.lat, b.sw.lng, b.ne.lat, b.ne.lng].map(round5).join(',');
}

/** Normalize a sort name: the app's `recommended` is the web's `relevance`. */
export function parseSort(raw: unknown): SearchSort | undefined {
  if (raw === 'recommended') return 'relevance';
  return typeof raw === 'string' && (SEARCH_SORTS as readonly string[]).includes(raw) ? (raw as SearchSort) : undefined;
}

export function parseSearchQuery(sp: RawParams): SearchQuery {
  const f: SearchQuery = {};
  const q = read(sp, 'q')?.trim();
  if (q) f.q = q.slice(0, 200);

  const purpose = read(sp, 'purpose');
  if (purpose === 'sale' || purpose === 'rent') f.purpose = purpose;

  const types = read(sp, 'property_type');
  if (types) {
    const parsed = [...new Set(types.split(','))].filter((t): t is SearchPropertyType =>
      (SEARCH_PROPERTY_TYPES as readonly string[]).includes(t),
    );
    if (parsed.length) f.property_type = parsed;
  }

  for (const key of ['city_id', 'sub_city_id'] as const) {
    const v = read(sp, key);
    if (v && UUIDISH.test(v)) f[key] = v.toLowerCase();
  }
  const hood = read(sp, 'neighborhood')?.trim();
  if (hood) f.neighborhood = hood.slice(0, 100);

  f.min_price = num(read(sp, 'min_price'));
  f.max_price = num(read(sp, 'max_price'));
  f.min_area = num(read(sp, 'min_area'));
  f.max_area = num(read(sp, 'max_area'));
  f.bedrooms = count(read(sp, 'bedrooms'));
  f.bathrooms = count(read(sp, 'bathrooms'));
  f.min_bedrooms = count(read(sp, 'min_bedrooms'));
  f.min_bathrooms = count(read(sp, 'min_bathrooms'));

  for (const key of BOOL_KEYS) if (read(sp, key) === '1') f[key] = true;

  f.bbox = parseBbox(read(sp, 'bbox'));
  f.sort = parseSort(read(sp, 'sort'));
  return compactSearchQuery(f);
}

/** The URL form. Recommended (`relevance`) is the default and is left out, as the portal always did. */
export function searchQueryToParams(f: SearchQuery): Record<string, string> {
  const p: Record<string, string> = {};
  if (f.q?.trim()) p.q = f.q.trim();
  if (f.purpose) p.purpose = f.purpose;
  if (f.property_type?.length) p.property_type = f.property_type.join(',');
  if (f.city_id) p.city_id = f.city_id;
  if (f.sub_city_id) p.sub_city_id = f.sub_city_id;
  if (f.neighborhood?.trim()) p.neighborhood = f.neighborhood.trim();
  for (const key of ['min_price', 'max_price', 'bedrooms', 'bathrooms', 'min_bedrooms', 'min_bathrooms', 'min_area', 'max_area'] as const) {
    const v = f[key];
    if (v != null) p[key] = String(v);
  }
  for (const key of BOOL_KEYS) if (f[key]) p[key] = '1';
  if (f.bbox) p.bbox = formatBbox(f.bbox);
  if (f.sort && f.sort !== 'relevance') p.sort = f.sort;
  return p;
}

/** One stable string per search: two equal searches give the same key whatever order their keys were set in. */
export function searchQueryKey(f: SearchQuery): string {
  const p = searchQueryToParams(f);
  return Object.keys(p)
    .sort()
    .map((k) => `${k}=${encodeURIComponent(p[k] as string)}`)
    .join('&');
}

/**
 * A saved search's stored `filters` (jsonb), whichever client wrote it, as a `SearchQuery`. The portal stores this module's own keys;
 * the app stores its camelCase shape (`text`, `types: ['Apartment']`, `priceMin`, `minBeds`, `subcity` as a name, ...). A key neither
 * shape knows is ignored, and so is a value of the wrong type: the alert then matches on what it can read rather than on nothing.
 * The app's `subcity` is a name, not an id, so it is carried as the neighborhood-or-area text the search matches on places.
 */
export function savedFiltersToQuery(stored: unknown): SearchQuery {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  const s = stored as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : typeof v === 'string' ? num(v) : undefined);
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(s)) {
    if (typeof v === 'string') params[k] = v;
    else if (typeof v === 'number') params[k] = String(v);
    else if (v === true) params[k] = '1';
    else if (Array.isArray(v) && k === 'property_type') params[k] = v.filter((x) => typeof x === 'string').join(',');
  }
  const f = parseSearchQuery(params);

  // The app's shape.
  const text = str(s.text);
  if (text && !f.q) f.q = text.slice(0, 200);
  if (Array.isArray(s.types) && !f.property_type) {
    const types = s.types
      .map((t) => (typeof t === 'string' ? t.toLowerCase() : ''))
      .filter((t): t is SearchPropertyType => (SEARCH_PROPERTY_TYPES as readonly string[]).includes(t));
    if (types.length) f.property_type = [...new Set(types)];
  }
  f.min_price ??= n(s.priceMin);
  f.max_price ??= n(s.priceMax);
  f.min_area ??= n(s.areaMin);
  f.max_area ??= n(s.areaMax);
  const minBeds = n(s.minBeds);
  if (minBeds != null && Number.isInteger(minBeds) && f.bedrooms == null) f.min_bedrooms ??= minBeds;
  const minBaths = n(s.minBaths);
  if (minBaths != null && Number.isInteger(minBaths) && f.bathrooms == null) f.min_bathrooms ??= minBaths;
  // The id first: a sub-city the app picked from the list is its id, and its name then says nothing more.
  if (typeof s.subCityId === 'string' && UUIDISH.test(s.subCityId)) f.sub_city_id ??= s.subCityId.toLowerCase();
  if (typeof s.cityId === 'string' && UUIDISH.test(s.cityId)) f.city_id ??= s.cityId.toLowerCase();
  const subcity = str(s.subcity);
  if (subcity && !f.sub_city_id && !f.neighborhood) f.neighborhood = subcity.slice(0, 100);
  if (Array.isArray(s.amenities)) {
    for (const key of [...AMENITY_KEYS, 'is_furnished'] as const) if (s.amenities.includes(key)) f[key] = true;
  }
  if (s.verifiedOnly === true) f.verified_only = true;
  // A saved search never stores a viewport or a sort that should narrow its alerts.
  delete f.bbox;
  delete f.sort;
  return compactSearchQuery(f);
}
