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
  /** Fired (debounced by Leaflet's `moveend`) whenever the viewport settles. */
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

// Leaflet in a WebView — the only Expo Go-compatible map (react-native-maps needs a dev
// build). Markers are Airbnb-style price pills; every settled pan posts the new bounds so
// the React Native feed can re-query live.
function buildHtml(pins: MapPin[], dark: boolean): string {
  const data = JSON.stringify(pins);
  // Dark mode swaps in CartoDB's dark basemap + dark pill styling; light keeps OSM.
  const bg = dark ? MAP_DARK_BG : MAP_LIGHT_BG;
  const tiles = dark
    ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'
    : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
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
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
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

    var map = L.map('map', { zoomControl: false, attributionControl: false })
      .setView([${CENTER.lat}, ${CENTER.lng}], ${CENTER.zoom});
    L.tileLayer('${tiles}', { maxZoom: 19 }).addTo(map);

    var group = [];
    pins.forEach(function (p) {
      var layer;
      if (p.showMap) {
        // Exact location approved — precise price pin.
        var icon = L.divIcon({ className: '', html: '<div class="pin">' + p.price + '</div>', iconAnchor: [28, 16] });
        layer = L.marker([p.lat, p.lng], { icon: icon }).addTo(map);
      } else {
        // Anti-leakage: generalized ${AREA_RADIUS_M} m area instead of an exact pin.
        layer = L.circle([p.lat, p.lng], {
          radius: ${AREA_RADIUS_M},
          color: '${areaColor}', weight: 1.5, opacity: 0.9,
          fillColor: '${areaColor}', fillOpacity: 0.15
        }).addTo(map);
      }
      layer.on('click', function () { post({ type: 'select', id: p.id }); });
      group.push(layer);
    });

    if (group.length) {
      map.fitBounds(L.featureGroup(group).getBounds().pad(0.2));
    }

    function emitBounds() {
      var b = map.getBounds();
      post({ type: 'bounds', north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() });
    }
    map.on('moveend', emitBounds);
    map.whenReady(function () { setTimeout(emitBounds, 0); });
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
  // Leaflet and must not reload the WebView (which would reset the viewport).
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
