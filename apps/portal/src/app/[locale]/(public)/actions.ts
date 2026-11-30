'use server';

import { getListingCardsByIds } from '@Gezalink/api/public/listing-detail';
import { countListings, searchAutocomplete } from '@Gezalink/api/public/search';
import { listingIdsSchema, parseFilters } from '@/lib/search-filters-schema';

/**
 * Client-callable card hydration for the guest Favorites / Recently-viewed
 * surfaces, which hold only listing IDs in localStorage. Preserves order and
 * drops listings that are no longer active. Input is bounded and re-validated.
 */
export async function hydrateListingCards(ids: unknown) {
  const parsed = listingIdsSchema.safeParse(ids);
  if (!parsed.success || parsed.data.length === 0) return [];
  return getListingCardsByIds(parsed.data);
}

export interface SearchSuggestions {
  areas: { id: string; name: string }[];
  listings: { id: string; title: string; area: string }[];
}

/**
 * Search-box suggestions: matching sub-cities and a few listings. `searchAutocomplete`
 * rate-limits and sanitises; the length bound here keeps a hostile caller from
 * posting a megabyte string at it.
 */
export async function suggestSearch(q: unknown): Promise<SearchSuggestions> {
  if (typeof q !== 'string' || q.trim().length < 2 || q.length > 100) return { areas: [], listings: [] };
  const res = await searchAutocomplete(q);
  return {
    areas: res.subCities,
    listings: res.listings.map((l) => ({ id: l.id, title: l.title, area: l.sub_city.name })),
  };
}

/** Result count for a draft filter set, behind the filter sheet's "Show n homes". */
export async function countFilteredListings(filters: unknown): Promise<number | null> {
  const parsed = parseFilters(filters);
  return parsed ? countListings(parsed) : null;
}
