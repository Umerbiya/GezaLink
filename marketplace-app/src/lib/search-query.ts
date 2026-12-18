/**
 * The smart search's rules in the app (flag `v2_smart_search`): `@Gezalink/api-client` `searchQuery`, the copy of
 * `@Gezalink/core-sdk/search` held equal by `packages/core-sdk/src/__fixtures__/search-query.json`.
 *
 * The app keeps its own filter shape (`SearchFilters`, camelCase, saved as it always was); `toSearchParams` turns it into the search URL
 * the web uses, through the same `savedFiltersToQuery` the saved-search alerts read it with, so the screen, the count and the alert
 * can never disagree about what a filter set means.
 */
import { searchQuery } from '@Gezalink/api-client';

import type { ListingQuery } from '@/services/listings';
import type { PropertyType } from '@/types/property';
import type { AmenityFilter, SearchFilters } from '@/types/search';

export const { highlightRanges, normalizeSearchText, SEARCH_LIMITS } = searchQuery;

export type SearchSort = 'recommended' | 'newest' | 'price_asc' | 'price_desc';

/** The query string of `discovery.search` for `q`, sorted by `sort` (Recommended is the default and left out). */
export function toSearchParams(q: ListingQuery, sort: SearchSort = 'recommended'): Record<string, string> {
  const params = searchQuery.searchQueryToParams(searchQuery.savedFiltersToQuery({ ...q, text: q.text ?? '' }));
  if (sort !== 'recommended') params.sort = sort;
  return params;
}

/** One stable key per search (the feed's cache key): equal searches give the same string whatever order their keys were set in. */
export function searchKey(q: ListingQuery, sort: SearchSort = 'recommended'): string {
  const p = toSearchParams(q, sort);
  return Object.keys(p)
    .sort()
    .map((k) => `${k}=${encodeURIComponent(p[k] as string)}`)
    .join('&');
}

/** `south,west,north,east`, as the map's viewport is sent. */
export function formatBbox(b: { south: number; west: number; north: number; east: number }): string {
  return searchQuery.formatBbox({ sw: { lat: b.south, lng: b.west }, ne: { lat: b.north, lng: b.east } });
}

const TYPE_NAMES: Record<string, PropertyType> = {
  house: 'House',
  apartment: 'Apartment',
  condo: 'Condo',
  commercial: 'Commercial',
  land: 'Land',
};
const AMENITIES: readonly AmenityFilter[] = [
  'has_parking',
  'has_generator',
  'has_water_tank',
  'has_elevator',
  'has_security_guard',
  'has_balcony_terrace',
  'is_furnished',
];

/**
 * A search URL (a suggestion's `params`) as the app's filters, for a pick in the suggestions. The app's bedroom and bathroom controls are
 * "at least", so an exact "2 bed" from the text is applied as 2+ (the list then holds the 2-bed listings and larger ones).
 */
export function fromSearchParams(params: Record<string, string>, placeLabel?: string): Partial<SearchFilters> {
  const q = searchQuery.parseSearchQuery(params);
  const f: Partial<SearchFilters> = { text: q.q ?? '' };
  if (q.property_type?.length) f.types = q.property_type.map((t) => TYPE_NAMES[t]).filter((t): t is PropertyType => !!t);
  if (q.purpose) f.purpose = q.purpose;
  if (q.min_price != null) f.priceMin = q.min_price;
  if (q.max_price != null) f.priceMax = q.max_price;
  if (q.min_area != null) f.areaMin = q.min_area;
  if (q.max_area != null) f.areaMax = q.max_area;
  const beds = q.min_bedrooms ?? q.bedrooms;
  if (beds != null) f.minBeds = beds;
  const baths = q.min_bathrooms ?? q.bathrooms;
  if (baths != null) f.minBaths = baths;
  if (q.city_id) f.cityId = q.city_id;
  if (q.sub_city_id) {
    f.subCityId = q.sub_city_id;
    if (placeLabel && !q.neighborhood) f.subcity = placeLabel;
  }
  if (q.neighborhood) f.neighborhood = q.neighborhood;
  const amenities = AMENITIES.filter((a) => q[a]);
  if (amenities.length) f.amenities = amenities;
  if (q.verified_only) f.verifiedOnly = true;
  return f;
}
