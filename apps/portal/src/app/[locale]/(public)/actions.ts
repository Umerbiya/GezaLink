'use server';

import { getListingCardsByIds } from '@Gezalink/api/public/listing-detail';

/**
 * Client-callable card hydration for the guest Favorites / Recently-viewed
 * surfaces, which hold only listing IDs in localStorage. Preserves order and
 * drops listings that are no longer active.
 */
export async function hydrateListingCards(ids: string[]) {
  if (!ids || ids.length === 0) return [];
  return getListingCardsByIds(ids);
}
