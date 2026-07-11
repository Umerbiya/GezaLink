import * as Location from 'expo-location';
import { Crosshair, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { Button } from '@/components/ui/button';
import { Caption, Heading } from '@/components/ui/typography';
import { useThemeColors } from '@/providers/theme-provider';

export interface LatLng {
  lat: number;
  lng: number;
}

// Addis Ababa (Meskel Square) — default center when nothing is picked yet.
const DEFAULT_CENTER: LatLng = { lat: 9.0107, lng: 38.7612 };

function buildHtml(center: LatLng, hasPin: boolean, dark: boolean): string {
  const tiles = dark
    ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'
    : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>html,body,#map{height:100%;margin:0;padding:0}</style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', { zoomControl: false }).setView([${center.lat}, ${center.lng}], 14);
    L.tileLayer('${tiles}', { maxZoom: 19 }).addTo(map);
    var marker = null;
    function post(latlng){
      window.ReactNativeWebView.postMessage(JSON.stringify({ lat: latlng.lat, lng: latlng.lng }));
    }
    function place(latlng){
      if (marker) { marker.setLatLng(latlng); }
      else {
        marker = L.marker(latlng, { draggable: true }).addTo(map);
        marker.on('dragend', function(){ post(marker.getLatLng()); });
      }
      post(latlng);
    }
    map.on('click', function(e){ place(e.latlng); });
    if (${hasPin ? 'true' : 'false'}) { place({ lat: ${center.lat}, lng: ${center.lng} }); }
    // Called from RN to recenter (e.g. "use my location").
    window.recenter = function(lat, lng){ map.setView([lat, lng], 15); place({ lat: lat, lng: lng }); };
  </script>
</body>
</html>`;
}

export interface MapPickerProps {
  visible: boolean;
  initial?: LatLng | null;
  dark?: boolean;
  onClose: () => void;
  onPick: (point: LatLng) => void;
}

/** Full-screen map picker: tap or drag the pin to set a listing's coordinates. */
export function MapPicker({ visible, initial, dark = false, onClose, onPick }: MapPickerProps) {
  const colors = useThemeColors();
  const webRef = useRef<WebView>(null);
  const [picked, setPicked] = useState<LatLng | null>(initial ?? null);
  const [locating, setLocating] = useState(false);

  const center = initial ?? DEFAULT_CENTER;

  const onMessage = (e: WebViewMessageEvent) => {
    try {
      const p = JSON.parse(e.nativeEvent.data) as LatLng;
      if (typeof p.lat === 'number' && typeof p.lng === 'number') setPicked(p);
    } catch {
      // ignore malformed messages
    }
  };

  const useMyLocation = async () => {
    setLocating(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) return;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude, longitude } = pos.coords;
      webRef.current?.injectJavaScript(`window.recenter(${latitude}, ${longitude}); true;`);
      setPicked({ lat: latitude, lng: longitude });
    } finally {
      setLocating(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
        {/* Header */}
        <View className="flex-row items-center justify-between px-4 pb-2 pt-2">
          <View className="flex-row items-center gap-2">
            <Pressable
              accessibilityLabel="Close map"
              onPress={onClose}
              hitSlop={8}
              className="p-2"
            >
              <X size={22} color={colors.ink.DEFAULT} strokeWidth={2} />
            </Pressable>
            <Heading level="h3">Pin your property</Heading>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => void useMyLocation()}
            hitSlop={8}
            className="flex-row items-center gap-1.5 rounded-pill bg-brand-tint px-3 py-2"
          >
            <Crosshair size={15} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="font-semibold text-brand-primary">
              {locating ? 'Locating…' : 'My location'}
            </Caption>
          </Pressable>
        </View>

        {/* Map */}
        <View className="flex-1 overflow-hidden">
          <WebView
            ref={webRef}
            originWhitelist={['*']}
            source={{ html: buildHtml(center, !!initial, dark) }}
            onMessage={onMessage}
            style={{ flex: 1 }}
          />
        </View>

        {/* Footer */}
        <View className="gap-2 px-5 pb-2 pt-3">
          <Caption className="text-center">
            {picked
              ? `Selected: ${picked.lat.toFixed(5)}, ${picked.lng.toFixed(5)}`
              : 'Tap the map to drop a pin, then drag to fine-tune.'}
          </Caption>
          <Button
            label="Use this location"
            size="lg"
            disabled={!picked}
            onPress={() => picked && onPick(picked)}
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
}
