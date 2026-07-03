/** Geographic helpers for the map-driven Discovery feed. */
import type { Property } from '@/types/property';

/** A rectangular map viewport (WGS84 degrees), as reported by Leaflet's `getBounds()`. */
export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

/** True when a coordinate falls inside the viewport rectangle. */
export function isWithinBounds(lat: number, lng: number, b: MapBounds): boolean {
  return lat <= b.north && lat >= b.south && lng <= b.east && lng >= b.west;
}

/** True when the listing has usable coordinates for the map. */
export function hasCoords(p: Property): p is Property & { lat: number; lng: number } {
  return typeof p.lat === 'number' && typeof p.lng === 'number';
}

/**
 * Filter listings to those visible in the current viewport. Falls back to the full
 * set when no bounds are known yet (initial paint) or when the viewport contains
 * nothing — so the feed is never mysteriously empty while the user is panning.
 */
export function listingsInBounds(listings: Property[], bounds: MapBounds | null): Property[] {
  if (!bounds) return listings;
  const inView = listings.filter((l) => hasCoords(l) && isWithinBounds(l.lat, l.lng, bounds));
  return inView.length > 0 ? inView : listings;
}
