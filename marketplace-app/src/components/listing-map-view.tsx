import { View } from 'react-native';
import { WebView } from 'react-native-webview';

export interface ListingMapViewProps {
  lat: number;
  lng: number;
  /**
   * When true the coordinate is the exact pin (a marker is drawn). When false the
   * backend already returned a jittered center, so we draw a generalized-area circle
   * instead of a marker — the true location is never derivable (map-leakage guard).
   */
  exact?: boolean;
  dark?: boolean;
  /** Emerald brand colour for the marker/circle, passed from the theme. */
  tint?: string;
  height?: number;
}

/** Approximate-area circle radius, in metres — matches the backend's 120–250 m jitter. */
const AREA_RADIUS_M = 320;

function buildHtml(lat: number, lng: number, exact: boolean, dark: boolean, tint: string): string {
  const tiles = dark
    ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'
    : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  // Non-interactive preview: dragging/zoom disabled so the map never fights the
  // vertical page scroll it sits inside, and never hijacks the user's touch.
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>html,body,#map{height:100%;margin:0;padding:0;background:transparent}</style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', {
      zoomControl: false, dragging: false, scrollWheelZoom: false,
      doubleClickZoom: false, touchZoom: false, boxZoom: false, keyboard: false, tap: false
    }).setView([${lat}, ${lng}], ${exact ? 15 : 14});
    L.tileLayer('${tiles}', { maxZoom: 19 }).addTo(map);
    ${
      exact
        ? `L.circleMarker([${lat}, ${lng}], { radius: 9, color: '#fff', weight: 2, fillColor: '${tint}', fillOpacity: 1 }).addTo(map);`
        : `L.circle([${lat}, ${lng}], { radius: ${AREA_RADIUS_M}, color: '${tint}', weight: 1.5, fillColor: '${tint}', fillOpacity: 0.15 }).addTo(map);`
    }
  </script>
</body>
</html>`;
}

/**
 * A compact, non-interactive map preview for the listing detail screen. Renders a precise
 * marker when the exact pin is permitted, or a fuzzy area circle otherwise. Reuses the same
 * Leaflet-in-WebView approach as the map picker (no native map dependency required).
 */
export function ListingMapView({
  lat,
  lng,
  exact = false,
  dark = false,
  tint = '#0E7A57',
  height = 180,
}: ListingMapViewProps) {
  return (
    <View
      className="overflow-hidden rounded-card border border-card-border"
      style={{ height }}
      pointerEvents="none"
    >
      <WebView
        originWhitelist={['*']}
        source={{ html: buildHtml(lat, lng, exact, dark, tint) }}
        scrollEnabled={false}
        style={{ flex: 1, backgroundColor: 'transparent' }}
      />
    </View>
  );
}
