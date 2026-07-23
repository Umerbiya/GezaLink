'use server';

import { getListingsInBounds } from '@Gezalink/api/public/map';
import type { SearchFilters } from '@/lib/marketplace-types';

/** Client-callable bounds fetch for the map view. */
export async function fetchMapPins(
  bounds: { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } },
  filters: SearchFilters,
) {
  return getListingsInBounds(bounds, filters as Parameters<typeof getListingsInBounds>[1]);
}
