// ============================================================================
// SEARCH PARAMS UTILITIES — no 'use client', safe for Server Components
// Pure functions: no React hooks, no browser APIs.
// ============================================================================

import type {
  SearchFilters,
  SearchPropertyType,
  SearchPurpose,
  SearchSort,
  SearchTier,
} from '@kiraylink/api/public/search';

// ============================================================================
// URL KEY MAP
// ============================================================================

export const PARAM = {
  q: 'q',
  purpose: 'purpose',
  property_type: 'property_type',
  sub_city_id: 'subcity',
  min_price: 'min_price',
  max_price: 'max_price',
  bedrooms: 'bedrooms',
  bathrooms: 'bathrooms',
  min_area: 'min_area',
  max_area: 'max_area',
  has_parking: 'parking',
  has_generator: 'generator',
  has_water_tank: 'water_tank',
  has_elevator: 'elevator',
  has_security_guard: 'security',
  has_balcony_terrace: 'balcony',
  is_furnished: 'furnished',
  tier: 'tier',
  sort: 'sort',
  cursor: 'cursor',
} as const;

// ============================================================================
// READ — URLSearchParams → SearchFilters
// ============================================================================

export function parseSearchParams(sp: URLSearchParams): SearchFilters {
  const filters: SearchFilters = {};

  const q = sp.get(PARAM.q);
  if (q) filters.q = q;

  const purpose = sp.get(PARAM.purpose);
  if (purpose === 'sale' || purpose === 'rent') filters.purpose = purpose as SearchPurpose;

  const pt = sp.getAll(PARAM.property_type);
  if (pt.length > 0) {
    const valid = pt.filter((v) =>
      ['house', 'apartment', 'condo', 'commercial', 'land'].includes(v)
    ) as SearchPropertyType[];
    if (valid.length) filters.property_type = valid;
  }

  const subcity = sp.get(PARAM.sub_city_id);
  if (subcity) filters.sub_city_id = subcity;

  const minP = sp.get(PARAM.min_price);
  if (minP) { const n = parseInt(minP, 10); if (!isNaN(n)) filters.min_price = n; }

  const maxP = sp.get(PARAM.max_price);
  if (maxP) { const n = parseInt(maxP, 10); if (!isNaN(n)) filters.max_price = n; }

  const beds = sp.get(PARAM.bedrooms);
  if (beds) { const n = parseInt(beds, 10); if (!isNaN(n)) filters.bedrooms = n; }

  const baths = sp.get(PARAM.bathrooms);
  if (baths) { const n = parseInt(baths, 10); if (!isNaN(n)) filters.bathrooms = n; }

  const minA = sp.get(PARAM.min_area);
  if (minA) { const n = parseInt(minA, 10); if (!isNaN(n)) filters.min_area = n; }

  const maxA = sp.get(PARAM.max_area);
  if (maxA) { const n = parseInt(maxA, 10); if (!isNaN(n)) filters.max_area = n; }

  if (sp.get(PARAM.has_parking) === '1')        filters.has_parking = true;
  if (sp.get(PARAM.has_generator) === '1')      filters.has_generator = true;
  if (sp.get(PARAM.has_water_tank) === '1')     filters.has_water_tank = true;
  if (sp.get(PARAM.has_elevator) === '1')       filters.has_elevator = true;
  if (sp.get(PARAM.has_security_guard) === '1') filters.has_security_guard = true;
  if (sp.get(PARAM.has_balcony_terrace) === '1')filters.has_balcony_terrace = true;
  if (sp.get(PARAM.is_furnished) === '1')       filters.is_furnished = true;

  const tier = sp.get(PARAM.tier);
  if (tier === 'free' || tier === 'premium' || tier === 'all') {
    filters.tier = tier as SearchTier;
  }

  const sort = sp.get(PARAM.sort);
  if (['newest', 'price_asc', 'price_desc', 'relevance'].includes(sort ?? '')) {
    filters.sort = sort as SearchSort;
  }

  return filters;
}

// ============================================================================
// WRITE — SearchFilters → URLSearchParams
// ============================================================================

export function filtersToParams(filters: SearchFilters, cursor?: string): URLSearchParams {
  const p = new URLSearchParams();

  if (filters.q)                    p.set(PARAM.q, filters.q);
  if (filters.purpose)              p.set(PARAM.purpose, filters.purpose);
  if (filters.property_type?.length) {
    filters.property_type.forEach((t: string) => p.append(PARAM.property_type, t));
  }
  if (filters.sub_city_id)          p.set(PARAM.sub_city_id, filters.sub_city_id);
  if (filters.min_price !== undefined) p.set(PARAM.min_price, String(filters.min_price));
  if (filters.max_price !== undefined) p.set(PARAM.max_price, String(filters.max_price));
  if (filters.bedrooms !== undefined)  p.set(PARAM.bedrooms, String(filters.bedrooms));
  if (filters.bathrooms !== undefined) p.set(PARAM.bathrooms, String(filters.bathrooms));
  if (filters.min_area !== undefined)  p.set(PARAM.min_area, String(filters.min_area));
  if (filters.max_area !== undefined)  p.set(PARAM.max_area, String(filters.max_area));
  if (filters.has_parking)           p.set(PARAM.has_parking, '1');
  if (filters.has_generator)         p.set(PARAM.has_generator, '1');
  if (filters.has_water_tank)        p.set(PARAM.has_water_tank, '1');
  if (filters.has_elevator)          p.set(PARAM.has_elevator, '1');
  if (filters.has_security_guard)    p.set(PARAM.has_security_guard, '1');
  if (filters.has_balcony_terrace)   p.set(PARAM.has_balcony_terrace, '1');
  if (filters.is_furnished)          p.set(PARAM.is_furnished, '1');
  if (filters.tier && filters.tier !== 'all') p.set(PARAM.tier, filters.tier);
  if (filters.sort && filters.sort !== 'newest') p.set(PARAM.sort, filters.sort);
  if (cursor)                        p.set(PARAM.cursor, cursor);

  return p;
}

// ============================================================================
// COUNT ACTIVE FILTERS — used server-side for badge rendering
// ============================================================================

export function countActiveFilters(f: SearchFilters): number {
  let count = 0;
  if (f.q)                   count++;
  if (f.purpose)             count++;
  if (f.property_type?.length) count += f.property_type.length;
  if (f.sub_city_id)         count++;
  if (f.min_price !== undefined || f.max_price !== undefined) count++;
  if (f.bedrooms !== undefined)  count++;
  if (f.bathrooms !== undefined) count++;
  if (f.min_area !== undefined || f.max_area !== undefined) count++;
  const amenities = [
    f.has_parking, f.has_generator, f.has_water_tank,
    f.has_elevator, f.has_security_guard, f.has_balcony_terrace,
  ].filter(Boolean).length;
  count += amenities;
  if (f.is_furnished)        count++;
  if (f.tier && f.tier !== 'all') count++;
  return count;
}
