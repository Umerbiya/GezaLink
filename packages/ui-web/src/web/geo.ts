import type { Feature, Polygon } from 'geojson';

/**
 * A GeoJSON polygon approximating a geodesic circle of `radiusMeters` around
 * `[lng, lat]`. MapLibre GL has no `L.circle` equivalent, so the anti-leakage
 * generalized-area circles (drawn for `show_map = false` listings) are rendered
 * as a filled polygon on a GeoJSON source instead. `points` controls smoothness.
 */
export function circlePolygon(
  lng: number,
  lat: number,
  radiusMeters: number,
  points = 64,
): Feature<Polygon> {
  const coords: [number, number][] = [];
  // Metres → degrees. Latitude is ~constant; longitude shrinks by cos(lat).
  const latDelta = (radiusMeters / 6_378_137) * (180 / Math.PI);
  const lngDelta = latDelta / Math.cos((lat * Math.PI) / 180);

  for (let i = 0; i <= points; i += 1) {
    const theta = (i / points) * 2 * Math.PI;
    coords.push([lng + lngDelta * Math.cos(theta), lat + latDelta * Math.sin(theta)]);
  }

  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [coords] },
  };
}
