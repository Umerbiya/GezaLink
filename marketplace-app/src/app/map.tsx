import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import { IconButton } from '@/components/ui/icon-button';
import { Caption } from '@/components/ui/typography';
import { formatPriceCompact } from '@/lib/format';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

interface Pin {
  id: string;
  title: string;
  price: string;
  lat: number;
  lng: number;
  /** Exact pin when true; generalized-area circle when false (anti-leakage). */
  showMap: boolean;
}

const MAP_LIGHT_BG = '#FAFAF8';
const MAP_DARK_BG = '#0D0F0E';

/** Pages are loaded until the map holds this many listings (5 pages of 50). */
const MAP_PIN_LIMIT = 250;

// Radius (metres) of the generalized-area circle for leakage-protected listings.
const AREA_RADIUS_M = 400;

// MapLibre GL map in a WebView — works in Expo Go (react-native-maps needs a dev build).
// OpenFreeMap has no dark style, so `positron` (light) is used in both themes; the
// WebView backdrop + chrome still switch with the theme.
function buildHtml(pins: Pin[], dark: boolean, approximateAreaLabel: string): string {
  const data = JSON.stringify(pins);
  const areaLabel = JSON.stringify(approximateAreaLabel);
  const bg = dark ? MAP_DARK_BG : MAP_LIGHT_BG;
  const areaColor = dark ? '#12936A' : '#0E7A57';
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.css" />
  <script src="https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.js"></script>
  <style>html,body,#map{height:100%;margin:0;padding:0;background:${bg}}</style>
</head>
<body>
  <div id="map"></div>
  <script>
    var pins = ${data};
    var map = new maplibregl.Map({
      container: 'map',
      style: '${dark ? 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' : 'https://tiles.openfreemap.org/styles/positron'}',
      center: [38.77, 8.995],
      zoom: 12,
      attributionControl: { compact: true }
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

    map.on('load', function () {
      var bounds = new maplibregl.LngLatBounds();
      var areaFeatures = [];

      pins.forEach(function (p) {
        bounds.extend([p.lng, p.lat]);
        var popup = new maplibregl.Popup({ offset: 20, closeButton: false })
          .setHTML('<b>' + p.title + '</b><br/>' + p.price + (p.showMap ? '' : '<br/><i>' + ${areaLabel} + '</i>'));

        if (p.showMap) {
          var marker = new maplibregl.Marker().setLngLat([p.lng, p.lat]).setPopup(popup).addTo(map);
          marker.getElement().addEventListener('click', function () {
            if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(p.id);
          });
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
        map.on('click', 'areas-fill', function (e) {
          var id = e.features[0].properties.id;
          if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(id);
        });
        map.on('mouseenter', 'areas-fill', function () { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'areas-fill', function () { map.getCanvas().style.cursor = ''; });
      }

      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 56, maxZoom: 16, duration: 0 });
    });
  </script>
</body>
</html>`;
}

export default function MapScreen() {
  const colors = useThemeColors();
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { listings, hasMore, loadMore } = useListings();
  // The feed is paged; the map keeps loading pages until it has this many pins (or the feed ends).
  useEffect(() => {
    if (hasMore && listings.length < MAP_PIN_LIMIT) void loadMore();
  }, [hasMore, listings.length, loadMore]);
  const { t } = useTranslation();

  const pins = useMemo<Pin[]>(
    () =>
      listings.flatMap((l) =>
        l.lat != null && l.lng != null
          ? [{
              id: l.id,
              title: l.title,
              price: formatPriceCompact(l.price, l.priceUnit),
              lat: l.lat,
              lng: l.lng,
              showMap: l.showMap === true,
            }]
          : [],
      ),
    [listings],
  );

  const approximateAreaLabel = t('map.approximateArea');
  const html = useMemo(
    () => buildHtml(pins, dark, approximateAreaLabel),
    [pins, dark, approximateAreaLabel],
  );

  return (
    <View className="flex-1 bg-neutral-bg">
      <WebView
        originWhitelist={['*']}
        source={{ html }}
        style={{ flex: 1, backgroundColor: dark ? MAP_DARK_BG : MAP_LIGHT_BG }}
        onMessage={(e) => {
          const id = e.nativeEvent.data;
          if (id) router.push({ pathname: '/listing/[id]', params: { id } });
        }}
      />

      <View
        style={{ paddingTop: insets.top + 8 }}
        className="absolute left-0 right-0 top-0 flex-row items-center gap-2 px-4"
      >
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          className="bg-card-bg/95"
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <View className="rounded-pill bg-card-bg/95 px-4 py-2">
          <Caption className="font-semibold text-ink">{t('map.onMap', { count: pins.length })}</Caption>
        </View>
      </View>
    </View>
  );
}
