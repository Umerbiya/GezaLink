import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, ChevronRight } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import { IconButton } from '@/components/ui/icon-button';
import { Caption } from '@/components/ui/typography';
import { formatPriceCompact } from '@/lib/format';
import { resolveMediaUrl } from '@/lib/media-url';
import { formatBbox } from '@/lib/search-query';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useFlag } from '@/providers/remote-config-provider';
import { fetchSmartMap, type MapPin } from '@/services/api/search-repo';
import type { ListingQuery } from '@/services/listings';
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

/**
 * The smart search's map (flag `v2_smart_search`). The page is built once; the app pushes the pins of the viewport in with
 * `window.setPins` and the highlighted one with `window.highlight`, so a pan never reloads the map. The page posts JSON: `bounds` after
 * every move, `select` on a tap. Titles never enter the page (the card under the map is native), so a listing's text cannot become markup.
 */
function buildSmartHtml(dark: boolean): string {
  const bg = dark ? MAP_DARK_BG : MAP_LIGHT_BG;
  const brand = dark ? '#12936A' : '#0E7A57';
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
    function post(o) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(o)); }
    var map = new maplibregl.Map({
      container: 'map',
      style: '${dark ? 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' : 'https://tiles.openfreemap.org/styles/positron'}',
      center: [38.77, 8.995],
      zoom: 12,
      attributionControl: { compact: true }
    });
    var ready = false, pending = null, selected = '';
    function circlePolygon(lng, lat, radiusM, id) {
      var pts = [], latD = (radiusM / 6378137) * (180 / Math.PI);
      var lngD = latD / Math.cos(lat * Math.PI / 180);
      for (var i = 0; i <= 48; i++) {
        var t = (i / 48) * 2 * Math.PI;
        pts.push([lng + lngD * Math.cos(t), lat + latD * Math.sin(t)]);
      }
      return { type: 'Feature', properties: { id: id }, geometry: { type: 'Polygon', coordinates: [pts] } };
    }
    function sendBounds() {
      var b = map.getBounds();
      post({ type: 'bounds', south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() });
    }
    window.setPins = function (pins) {
      if (!ready) { pending = pins; return; }
      var exact = [], areas = [];
      pins.forEach(function (p) {
        if (p.e) exact.push({ type: 'Feature', properties: { id: p.id }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } });
        else areas.push(circlePolygon(p.lng, p.lat, ${AREA_RADIUS_M}, p.id));
      });
      map.getSource('pins').setData({ type: 'FeatureCollection', features: exact });
      map.getSource('areas').setData({ type: 'FeatureCollection', features: areas });
    };
    window.highlight = function (id) {
      selected = id || '';
      if (!ready) return;
      map.setPaintProperty('pins', 'circle-radius', ['case', ['==', ['get', 'id'], selected], 10, 7]);
      map.setPaintProperty('areas-fill', 'fill-opacity', ['case', ['==', ['get', 'id'], selected], 0.35, 0.15]);
    };
    map.on('load', function () {
      map.addSource('areas', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('pins', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': '${brand}', 'fill-opacity': 0.15 } });
      map.addLayer({ id: 'areas-line', type: 'line', source: 'areas', paint: { 'line-color': '${brand}', 'line-width': 1.5 } });
      map.addLayer({ id: 'pins', type: 'circle', source: 'pins', paint: {
        'circle-color': '${brand}', 'circle-radius': 7, 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 } });
      ['pins', 'areas-fill'].forEach(function (layer) {
        map.on('click', layer, function (e) {
          e.preventDefault();
          post({ type: 'select', id: e.features[0].properties.id });
        });
      });
      map.on('click', function (e) { if (!e.defaultPrevented) post({ type: 'select', id: '' }); });
      map.on('moveend', sendBounds);
      ready = true;
      if (pending) { window.setPins(pending); pending = null; }
      window.highlight(selected);
      sendBounds();
    });
  </script>
</body>
</html>`;
}

/** The search the map was opened with (`/map?filters=<json>` from the search tab); anything unreadable is no filter. */
function readFilters(raw: string | string[] | undefined): ListingQuery {
  if (typeof raw !== 'string' || raw.length > 4000) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ListingQuery) : {};
  } catch {
    return {};
  }
}

const BOUNDS_DEBOUNCE_MS = 300;

function SmartMapScreen() {
  const colors = useThemeColors();
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { filters: rawFilters } = useLocalSearchParams<{ filters?: string }>();
  const filters = useMemo(() => readFilters(rawFilters), [rawFilters]);

  const web = useRef<WebView>(null);
  const [bbox, setBbox] = useState<string | null>(null);
  const [result, setResult] = useState<{ bbox: string; pins: MapPin[]; total: number } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (!bbox) return;
    let live = true;
    fetchSmartMap(filters, bbox)
      .then((r) => {
        if (!live) return;
        setResult({ bbox, ...r });
        const pins = r.pins.map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, e: p.show_map }));
        web.current?.injectJavaScript(`window.setPins(${JSON.stringify(pins)}); true;`);
      })
      .catch(() => live && setResult({ bbox, pins: [], total: 0 }));
    return () => {
      live = false;
    };
  }, [bbox, filters]);

  useEffect(() => {
    web.current?.injectJavaScript(`window.highlight(${JSON.stringify(selected ?? '')}); true;`);
  }, [selected]);

  const html = useMemo(() => buildSmartHtml(dark), [dark]);
  const loading = bbox != null && result?.bbox !== bbox;
  const pin = selected ? result?.pins.find((p) => p.id === selected) : undefined;
  const shown = result?.pins.length ?? 0;
  const total = result?.total ?? 0;

  return (
    <View className="flex-1 bg-neutral-bg">
      <WebView
        ref={web}
        originWhitelist={['*']}
        source={{ html }}
        style={{ flex: 1, backgroundColor: dark ? MAP_DARK_BG : MAP_LIGHT_BG }}
        onMessage={(e) => {
          let msg: { type?: string; id?: string; south?: number; west?: number; north?: number; east?: number };
          try {
            msg = JSON.parse(e.nativeEvent.data);
          } catch {
            return;
          }
          if (msg.type === 'select') setSelected(msg.id || null);
          if (msg.type === 'bounds' && [msg.south, msg.west, msg.north, msg.east].every((n) => typeof n === 'number')) {
            const next = formatBbox({ south: msg.south!, west: msg.west!, north: msg.north!, east: msg.east! });
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => setBbox(next), BOUNDS_DEBOUNCE_MS);
          }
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
        <View className="flex-row items-center gap-2 rounded-pill bg-card-bg/95 px-4 py-2">
          {loading ? <ActivityIndicator size="small" color={colors.brand.primary} /> : null}
          <Caption className="font-semibold text-ink" testID="map-count">
            {loading && !result
              ? t('map.searching')
              : total > shown
                ? t('map.capped', { shown: shown.toLocaleString(), total: total.toLocaleString() })
                : t('map.inArea', { count: total.toLocaleString() })}
          </Caption>
        </View>
      </View>

      {pin ? (
        <View style={{ paddingBottom: insets.bottom + 12 }} className="absolute bottom-0 left-0 right-0 px-4">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={pin.title}
            onPress={() => router.push({ pathname: '/listing/[id]', params: { id: pin.id } })}
            className="flex-row items-center gap-3 rounded-card border border-card-border bg-card-bg p-2.5"
            style={({ pressed }) => (pressed ? { opacity: 0.9 } : undefined)}
          >
            <View className="h-16 w-20 overflow-hidden rounded-xl bg-brand-tint">
              {pin.image ? (
                <Image source={{ uri: resolveMediaUrl(pin.image) ?? undefined }} style={{ width: 80, height: 64 }} contentFit="cover" />
              ) : null}
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-[15px] font-semibold text-ink" numberOfLines={1}>
                {pin.title}
              </Text>
              <Caption className="font-semibold text-brand-primary">
                {formatPriceCompact(Number(pin.price), pin.purpose === 'sale' ? 'sale' : 'month')}
              </Caption>
              {!pin.show_map ? <Caption>{t('map.approximateArea')}</Caption> : null}
            </View>
            <ChevronRight size={20} color={colors.ink.muted} strokeWidth={2} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export default function MapScreen() {
  const smart = useFlag('v2_smart_search');
  return smart ? <SmartMapScreen /> : <LegacyMapScreen />;
}

function LegacyMapScreen() {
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
