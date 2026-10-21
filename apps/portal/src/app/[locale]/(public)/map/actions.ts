'use server';

import { getMapViewListings } from '@Gezalink/api/public/map';
import { parseMapViewInput } from '@/lib/search-filters-schema';

/**
 * Split-view fetch: map pins + full property cards for the same viewport.
 * A Server Action is a public endpoint, so the client's bounds and filters are
 * re-validated here before they reach the Prisma `where`.
 */
export async function fetchMapView(bounds: unknown, filters: unknown) {
  const input = parseMapViewInput(bounds, filters);
  if (!input) return { pins: [], listings: [], total: 0 };
  return getMapViewListings(input.bounds, input.filters);
}
