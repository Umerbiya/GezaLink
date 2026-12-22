import { describe, expect, it } from 'vitest';
import { parseFilters, parseMapViewInput, listingIdsSchema, cursorSchema } from './search-filters-schema';
import { parseSearchFilters } from './search-params';

const UUID = '3f2b8c1e-6a4d-4b7e-9c2a-1d5e8f0a7b31';
const BOUNDS = { sw: { lat: 8.9, lng: 38.7 }, ne: { lat: 9.1, lng: 38.9 } };

describe('search-filters-schema', () => {
  it('accepts everything parseSearchFilters can emit', () => {
    const sp = new URLSearchParams({
      q: 'Bole',
      purpose: 'rent',
      property_type: 'apartment,condo',
      sub_city_id: UUID,
      min_price: '1000',
      max_price: '50000',
      bedrooms: '2',
      bathrooms: '1',
      min_area: '40',
      max_area: '200',
      has_parking: '1',
      is_furnished: '1',
      sort: 'price_asc',
    });
    const filters = parseSearchFilters(sp);
    expect(parseFilters(filters)).toEqual(filters);
    expect(parseFilters({})).toEqual({});
    expect(parseFilters(undefined)).toEqual({});
  });

  it('drops the removed v1 `tier` filter instead of rejecting the search (S2.4)', () => {
    expect(parseFilters({ purpose: 'rent', tier: 'premium' })).toEqual({ purpose: 'rent' });
    // and the URL parser no longer emits it
    expect(parseSearchFilters(new URLSearchParams({ tier: 'premium' }))).toEqual({});
  });

  it('rejects Prisma operator objects smuggled into a filter field', () => {
    expect(parseFilters({ sub_city_id: { not: null } })).toBeNull();
    expect(parseFilters({ purpose: { in: ['sale', 'rent'] } })).toBeNull();
    expect(parseFilters({ min_price: { lt: 0 } })).toBeNull();
    expect(parseFilters({ status: 'draft' })).toBeNull();
  });

  it('rejects out-of-range or non-finite values', () => {
    expect(parseFilters({ min_price: -1 })).toBeNull();
    expect(parseFilters({ bedrooms: 1.5 })).toBeNull();
    expect(parseFilters({ q: 'x'.repeat(201) })).toBeNull();
    expect(parseFilters({ has_parking: false })).toBeNull();
  });

  it('validates map bounds', () => {
    expect(parseMapViewInput(BOUNDS, {})).toEqual({ bounds: BOUNDS, filters: {} });
    expect(parseMapViewInput({ sw: { lat: 91, lng: 0 }, ne: BOUNDS.ne }, {})).toBeNull();
    expect(parseMapViewInput({ sw: BOUNDS.sw }, {})).toBeNull();
    expect(parseMapViewInput(BOUNDS, { sub_city_id: { not: null } })).toBeNull();
  });

  it('bounds cursor and id inputs', () => {
    expect(cursorSchema.safeParse(UUID).success).toBe(true);
    expect(cursorSchema.safeParse('1 OR 1=1').success).toBe(false);
    expect(listingIdsSchema.safeParse([UUID, 'stale-entry']).success).toBe(true);
    expect(listingIdsSchema.safeParse(Array(201).fill(UUID)).success).toBe(false);
    expect(listingIdsSchema.safeParse([{ id: UUID }]).success).toBe(false);
  });
});

describe('oversized arrays from a guest (dec-22 DEP-01)', () => {
  // zod 3 would build one issue per element; the bound answers with one, or with null, without walking the schema.
  const huge = Array(5000).fill({});

  it('are refused by the id list with a single issue', () => {
    const res = listingIdsSchema.safeParse(huge);
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.issues).toHaveLength(1);
  });

  it('are refused by the filters', () => {
    expect(parseFilters({ property_type: huge })).toBeNull();
  });
});
