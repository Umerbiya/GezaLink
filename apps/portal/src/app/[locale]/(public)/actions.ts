'use server';

import { getListingCardsByIds } from '@Gezalink/api/public/listing-detail';
import { listingIdsSchema } from '@/lib/search-filters-schema';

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
