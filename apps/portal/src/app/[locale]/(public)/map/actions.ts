'use server';

import { getListingsInBounds, getMapViewListings } from '@Gezalink/api/public/map';
import type { SearchFilters } from '@/lib/marketplace-types';

type Bounds = { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } };

/** Client-callable bounds fetch for the map view (pins only). */
export async function fetchMapPins(bounds: Bounds, filters: SearchFilters) {
  return getListingsInBounds(bounds, filters as Parameters<typeof getListingsInBounds>[1]);
}

/** Split-view fetch: map pins + full property cards for the same viewport. */
export async function fetchMapView(bounds: Bounds, filters: SearchFilters) {
  return getMapViewListings(bounds, filters as Parameters<typeof getMapViewListings>[1]);
}
