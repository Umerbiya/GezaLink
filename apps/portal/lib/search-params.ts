import type {
  SearchFilters,
  SearchPropertyType,
  SearchPurpose,
  SearchSort,
  SearchTier,
} from '@/lib/marketplace-types';

/**
 * Client-safe conversion between the URL query string and `SearchFilters`.
 * Server pages parse `searchParams` into filters for `searchListings`; client
 * filter controls serialize edited filters back to a query object for the
 * locale-aware router. Filters live in the URL so results are shareable + SEO
 * indexable.
 */

const PROPERTY_TYPES: SearchPropertyType[] = ['house', 'apartment', 'condo', 'commercial', 'land'];
const BOOL_KEYS = [
  'has_parking',
  'has_generator',
  'has_water_tank',
  'has_elevator',
  'has_security_guard',
  'has_balcony_terrace',
  'is_furnished',
] as const;

type RawParams = URLSearchParams | Record<string, string | string[] | undefined>;

function read(sp: RawParams, key: string): string | undefined {
  if (sp instanceof URLSearchParams) return sp.get(key) ?? undefined;
  const v = sp[key];
  return Array.isArray(v) ? v[0] : v;
}

function num(v: string | undefined): number | undefined {
  if (v == null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function parseSearchFilters(sp: RawParams): SearchFilters {
  const filters: SearchFilters = {};

  const q = read(sp, 'q');
  if (q) filters.q = q;

  const purpose = read(sp, 'purpose');
  if (purpose === 'sale' || purpose === 'rent') filters.purpose = purpose as SearchPurpose;

  const types = read(sp, 'property_type');
  if (types) {
    const parsed = types.split(',').filter((t): t is SearchPropertyType =>
      PROPERTY_TYPES.includes(t as SearchPropertyType),
    );
    if (parsed.length) filters.property_type = parsed;
  }

  const subCity = read(sp, 'sub_city_id');
  if (subCity) filters.sub_city_id = subCity;

  filters.min_price = num(read(sp, 'min_price'));
  filters.max_price = num(read(sp, 'max_price'));
  filters.bedrooms = num(read(sp, 'bedrooms'));
  filters.bathrooms = num(read(sp, 'bathrooms'));
  filters.min_area = num(read(sp, 'min_area'));
  filters.max_area = num(read(sp, 'max_area'));

  for (const key of BOOL_KEYS) {
    if (read(sp, key) === '1') filters[key] = true;
  }

  const tier = read(sp, 'tier');
  if (tier === 'all' || tier === 'free' || tier === 'premium') filters.tier = tier as SearchTier;

  const sort = read(sp, 'sort');
  if (sort === 'newest' || sort === 'price_asc' || sort === 'price_desc' || sort === 'relevance') {
    filters.sort = sort as SearchSort;
  }

  // Drop undefined numeric keys so callers get a clean object.
  return Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined)) as SearchFilters;
}

export function filtersToQuery(f: SearchFilters): Record<string, string> {
  const q: Record<string, string> = {};
  if (f.q) q.q = f.q;
  if (f.purpose) q.purpose = f.purpose;
  if (f.property_type?.length) q.property_type = f.property_type.join(',');
  if (f.sub_city_id) q.sub_city_id = f.sub_city_id;
  if (f.min_price != null) q.min_price = String(f.min_price);
  if (f.max_price != null) q.max_price = String(f.max_price);
  if (f.bedrooms != null) q.bedrooms = String(f.bedrooms);
  if (f.bathrooms != null) q.bathrooms = String(f.bathrooms);
  if (f.min_area != null) q.min_area = String(f.min_area);
  if (f.max_area != null) q.max_area = String(f.max_area);
  for (const key of BOOL_KEYS) if (f[key]) q[key] = '1';
  if (f.tier && f.tier !== 'all') q.tier = f.tier;
  if (f.sort && f.sort !== 'newest') q.sort = f.sort;
  return q;
}

/** Count of "active" filters for the UI badge (excludes q + sort). */
export function activeFilterCount(f: SearchFilters): number {
  let n = 0;
  if (f.purpose) n++;
  if (f.property_type?.length) n++;
  if (f.sub_city_id) n++;
  if (f.min_price != null || f.max_price != null) n++;
  if (f.bedrooms != null) n++;
  if (f.bathrooms != null) n++;
  if (f.min_area != null || f.max_area != null) n++;
  for (const key of BOOL_KEYS) if (f[key]) n++;
  return n;
}
