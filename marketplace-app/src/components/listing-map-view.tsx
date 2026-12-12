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

function buildHtml(lat: number, lng: number, exact: boolean, _dark: boolean, tint: string): string {
  // Non-interactive preview: all interaction disabled so the map never fights the
  // vertical page scroll it sits inside, and never hijacks the user's touch.
  // OpenFreeMap has no dark style — `positron` (light) is used in both themes.
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.css" />
  <script src="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.js"></script>
  <style>html,body,#map{height:100%;margin:0;padding:0;background:transparent}</style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = new maplibregl.Map({
      container: 'map',
      style: '${_dark ? 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' : 'https://tiles.openfreemap.org/styles/positron'}',
      center: [${lng}, ${lat}],
      zoom: ${exact ? 15 : 14},
      interactive: false,
      attributionControl: { compact: true }
    });

    function circlePolygon(lng, lat, radiusM) {
      var pts = [], latD = (radiusM / 6378137) * (180 / Math.PI);
      var lngD = latD / Math.cos(lat * Math.PI / 180);
      for (var i = 0; i <= 64; i++) {
        var t = (i / 64) * 2 * Math.PI;
        pts.push([lng + lngD * Math.cos(t), lat + latD * Math.sin(t)]);
      }
      return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
    }

    map.on('load', function () {
      ${
        exact
          ? `var el = document.createElement('div');
             el.style.width = '18px'; el.style.height = '18px'; el.style.borderRadius = '50%';
             el.style.background = '${tint}'; el.style.border = '2px solid #fff';
             el.style.boxShadow = '0 1px 4px rgba(0,0,0,0.35)';
             new maplibregl.Marker({ element: el }).setLngLat([${lng}, ${lat}]).addTo(map);`
          : `map.addSource('area', { type: 'geojson', data: circlePolygon(${lng}, ${lat}, ${AREA_RADIUS_M}) });
             map.addLayer({ id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': '${tint}', 'fill-opacity': 0.15 } });
             map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '${tint}', 'line-width': 1.5 } });`
      }
    });
  </script>
</body>
</html>`;
}

/**
 * A compact, non-interactive map preview for the listing detail screen. Renders a precise
 * marker when the exact pin is permitted, or a fuzzy area circle otherwise. Reuses the same
 * MapLibre-GL-in-WebView approach as the map picker (no native map dependency required).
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
