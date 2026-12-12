import { useColorScheme } from 'nativewind';
import { useEffect, useMemo, useRef } from 'react';
import { WebView } from 'react-native-webview';

import type { MapBounds } from '@/lib/geo';

export interface MapPin {
  id: string;
  /** Pre-formatted price shown inside the pill (e.g. "ETB 55K/mo"). */
  price: string;
  lat: number;
  lng: number;
  /**
   * MAP LEAKAGE GUARD. When true, render an exact price pin. When false, render
   * only a generalized-area circle (the backend has already obfuscated lat/lng).
   */
  showMap: boolean;
}

// Radius (metres) of the generalized-area circle drawn for leakage-protected
// listings. Requirement: a 300–500 m area around the property.
const AREA_RADIUS_M = 400;

export interface DiscoveryMapProps {
  pins: MapPin[];
  /** Fired on MapLibre's `moveend` whenever the viewport settles. */
  onBoundsChange?: (bounds: MapBounds) => void;
  /** Fired when a price pill is tapped. */
  onSelect?: (id: string) => void;
}

/** Default view: central Addis Ababa. */
const CENTER = { lat: 8.995, lng: 38.78, zoom: 12 };

// WebView/canvas backdrop shown before tiles paint — matches `neutral-bg` in each theme
// (see src/theme/tokens.ts) so there's no light flash while the map loads in dark mode.
const MAP_LIGHT_BG = '#FAFAF8';
const MAP_DARK_BG = '#0D0F0E';

// MapLibre GL in a WebView — the only Expo Go-compatible map (react-native-maps needs a dev
// build). Markers are Airbnb-style price pills; every settled pan posts the new bounds so
// the React Native feed can re-query live.
function buildHtml(pins: MapPin[], dark: boolean): string {
  const data = JSON.stringify(pins);
  // OpenFreeMap has no dark style — `positron` (light) is used in both themes; only the
  // WebView backdrop and pill styling switch with the theme.
  const bg = dark ? MAP_DARK_BG : MAP_LIGHT_BG;
  // Circle stroke/fill for area-only (leakage-protected) listings.
  const areaColor = dark ? '#12936A' : '#0E7A57';
  const pinCss = dark
    ? `.pin{background:#181B19;border:1.5px solid #12936A;color:#E7EFEA;font:600 12px/1 -apple-system,system-ui,sans-serif;
      padding:6px 9px;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,0.5);white-space:nowrap}
    .pin:active{background:#12936A;color:#0D0F0E}`
    : `.pin{background:#fff;border:1.5px solid #0E7A57;color:#0A5A40;font:600 12px/1 -apple-system,system-ui,sans-serif;
      padding:6px 9px;border-radius:999px;box-shadow:0 2px 6px rgba(0,0,0,0.18);white-space:nowrap}
    .pin:active{background:#0E7A57;color:#fff}`;
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.css" />
  <script src="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.js"></script>
  <style>
    html,body,#map{height:100%;margin:0;padding:0;background:${bg}}
    ${pinCss}
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var pins = ${data};
    var RN = window.ReactNativeWebView;
    function post(m){ if (RN) RN.postMessage(JSON.stringify(m)); }

    var map = new maplibregl.Map({
      container: 'map',
      style: '${dark ? 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' : 'https://tiles.openfreemap.org/styles/positron'}',
      center: [${CENTER.lng}, ${CENTER.lat}],
      zoom: ${CENTER.zoom},
      attributionControl: false
    });

    // GeoJSON polygon approximating a circle of ${AREA_RADIUS_M} m — MapLibre has no L.circle.
    function circlePolygon(lng, lat, radiusM) {
      var pts = [], latD = (radiusM / 6378137) * (180 / Math.PI);
      var lngD = latD / Math.cos(lat * Math.PI / 180);
      for (var i = 0; i <= 64; i++) {
        var t = (i / 64) * 2 * Math.PI;
        pts.push([lng + lngD * Math.cos(t), lat + latD * Math.sin(t)]);
      }
      return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
    }

    function emitBounds() {
      var b = map.getBounds();
      post({ type: 'bounds', north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() });
    }

    map.on('load', function () {
      var bounds = new maplibregl.LngLatBounds();
      var areaFeatures = [];

      pins.forEach(function (p) {
        bounds.extend([p.lng, p.lat]);
        if (p.showMap) {
          // Exact location approved — precise price pill.
          var el = document.createElement('div');
          el.className = 'pin';
          el.textContent = p.price;
          el.addEventListener('click', function () { post({ type: 'select', id: p.id }); });
          new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map);
        } else {
          // Anti-leakage: generalized ${AREA_RADIUS_M} m area instead of an exact pin.
          var f = circlePolygon(p.lng, p.lat, ${AREA_RADIUS_M});
          f.properties = { id: p.id };
          areaFeatures.push(f);
        }
      });

      if (areaFeatures.length) {
        map.addSource('areas', { type: 'geojson', data: { type: 'FeatureCollection', features: areaFeatures } });
        map.addLayer({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': '${areaColor}', 'fill-opacity': 0.15 } });
        map.addLayer({ id: 'areas-line', type: 'line', source: 'areas', paint: { 'line-color': '${areaColor}', 'line-width': 1.5 } });
        map.on('click', 'areas-fill', function (e) { post({ type: 'select', id: e.features[0].properties.id }); });
        map.on('mouseenter', 'areas-fill', function () { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'areas-fill', function () { map.getCanvas().style.cursor = ''; });
      }

      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 0 });

      map.on('moveend', emitBounds);
      setTimeout(emitBounds, 0);
    });
  </script>
</body>
</html>`;
}

/** Message shapes posted from the WebView bridge. */
type Incoming =
  | { type: 'bounds'; north: number; south: number; east: number; west: number }
  | { type: 'select'; id: string };

export function DiscoveryMap({ pins, onBoundsChange, onSelect }: DiscoveryMapProps) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  // Rebuild the HTML only when the marker set (or theme) changes — panning is internal to
  // MapLibre and must not reload the WebView (which would reset the viewport).
  const html = useMemo(() => buildHtml(pins, dark), [pins, dark]);

  // Latest callbacks via ref so the stable `onMessage` closure never goes stale.
  const handlers = useRef({ onBoundsChange, onSelect });
  useEffect(() => {
    handlers.current = { onBoundsChange, onSelect };
  });

  return (
    <WebView
      originWhitelist={['*']}
      source={{ html }}
      style={{ flex: 1, backgroundColor: dark ? MAP_DARK_BG : MAP_LIGHT_BG }}
      onMessage={(e) => {
        let msg: Incoming;
        try {
          msg = JSON.parse(e.nativeEvent.data) as Incoming;
        } catch {
          return;
        }
        if (msg.type === 'bounds') {
          handlers.current.onBoundsChange?.({ north: msg.north, south: msg.south, east: msg.east, west: msg.west });
        } else if (msg.type === 'select') {
          handlers.current.onSelect?.(msg.id);
        }
      }}
    />
  );
}
