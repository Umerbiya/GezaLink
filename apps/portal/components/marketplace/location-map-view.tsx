'use client';

import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import { circlePolygon } from '@Gezalink/ui-web/web/geo';
import { followMapTheme, mapStyleUrl } from '@Gezalink/ui-web/web/map-theme';
import 'maplibre-gl/dist/maplibre-gl.css';

const BRAND = '#0E7A57';
const AREA_RADIUS_M = 400;

// Brand-green pin for exact (show_map = true) locations. Injected raw as the
// marker element so it can't rely on the app's Tailwind token scan.
function createExactPin(): HTMLDivElement {
  const el = document.createElement('div');
  el.innerHTML = `
    <div class="flex items-center justify-center w-8 h-8 rounded-full shadow-lg border-2 border-white" style="background-color:${BRAND}">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-white"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
    </div>
  `;
  return el;
}

/**
 * Listing-location map. When `showMap` is true the API returned the exact pin and
 * we render a precise marker; otherwise the coordinate is deterministically
 * jittered server-side and we render only a generalized-area circle — the true
 * location is never derivable. `interactive` turns on pan/zoom and the zoom control (the
 * "larger map" dialog); the inline preview stays static. The OSM/OpenFreeMap attribution is
 * always shown, compact (audit C-09). Default-exported for the ssr:false dynamic import.
 */
export default function LocationMapView({
  lat,
  lng,
  showMap = false,
  interactive = false,
}: {
  lat: number;
  lng: number;
  showMap?: boolean;
  interactive?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: mapStyleUrl(),
      center: [lng, lat],
      zoom: 14,
      interactive,
      attributionControl: { compact: true },
    });
    const stopFollowingTheme = followMapTheme(map, ['area']);
    if (interactive) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    map.on('load', () => {
      if (showMap) {
        new maplibregl.Marker({ element: createExactPin(), anchor: 'bottom' })
          .setLngLat([lng, lat])
          .addTo(map);
      } else {
        map.addSource('area', { type: 'geojson', data: circlePolygon(lng, lat, AREA_RADIUS_M) });
        map.addLayer({ id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': BRAND, 'fill-opacity': 0.15 } });
        map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': BRAND, 'line-width': 2 } });
      }
    });

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);

    return () => {
      stopFollowingTheme();
      resizeObserver.disconnect();
      map.remove();
    };
  }, [lat, lng, showMap, interactive]);

  return <div ref={containerRef} className="h-full w-full" />;
}
