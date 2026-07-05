'use server';

import { getListingsInBounds, type LatLng, type MapPin } from '@Gezalink/api/public/map';
import type { SearchFilters } from '@Gezalink/api/public/search';
import { isValidLatitude, isValidLongitude } from '@Gezalink/api/sanitize';

function isValidBounds(bounds: { sw: LatLng; ne: LatLng }): boolean {
  return (
    isValidLatitude(bounds.sw.lat) &&
    isValidLongitude(bounds.sw.lng) &&
    isValidLatitude(bounds.ne.lat) &&
    isValidLongitude(bounds.ne.lng)
  );
}

export async function fetchMapPins(
  bounds: { sw: LatLng; ne: LatLng },
  filters: SearchFilters
): Promise<MapPin[]> {
  // Validate coordinates before passing to DB
  if (!isValidBounds(bounds)) {
    console.warn('fetchMapPins: invalid bounds received', bounds);
    return [];
  }
  return getListingsInBounds(bounds, filters);
}
