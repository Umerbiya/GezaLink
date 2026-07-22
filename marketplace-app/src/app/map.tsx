import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useMemo } from 'react';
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

// Radius (metres) of the generalized-area circle for leakage-protected listings.
const AREA_RADIUS_M = 400;

// Leaflet map in a WebView — works in Expo Go (react-native-maps needs a dev build).
function buildHtml(pins: Pin[], dark: boolean, approximateAreaLabel: string): string {
  const data = JSON.stringify(pins);
  const areaLabel = JSON.stringify(approximateAreaLabel);
  const bg = dark ? MAP_DARK_BG : MAP_LIGHT_BG;
  const tiles = dark
    ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'
    : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const areaColor = dark ? '#12936A' : '#0E7A57';
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>html,body,#map{height:100%;margin:0;padding:0;background:${bg}}</style>
</head>
<body>
  <div id="map"></div>
  <script>
    var pins = ${data};
    var map = L.map('map', { zoomControl: false }).setView([8.995, 38.77], 12);
    L.tileLayer('${tiles}', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap'
    }).addTo(map);
    var group = [];
    pins.forEach(function (p) {
      var layer;
      if (p.showMap) {
        layer = L.marker([p.lat, p.lng]).addTo(map);
      } else {
        // Anti-leakage: generalized ${AREA_RADIUS_M} m area instead of an exact pin.
        layer = L.circle([p.lat, p.lng], {
          radius: ${AREA_RADIUS_M},
          color: '${areaColor}', weight: 1.5, opacity: 0.9,
          fillColor: '${areaColor}', fillOpacity: 0.15
        }).addTo(map);
      }
      layer.bindPopup('<b>' + p.title + '</b><br/>' + p.price + (p.showMap ? '' : '<br/><i>' + ${areaLabel} + '</i>'));
      layer.on('click', function () {
        if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(p.id);
      });
      group.push(layer);
    });
    if (group.length) {
      map.fitBounds(L.featureGroup(group).getBounds().pad(0.25));
    }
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
  const { listings } = useListings();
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
