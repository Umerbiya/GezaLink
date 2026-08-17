'use client';

import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, Circle, Marker } from 'react-leaflet';
import L from 'leaflet';

const BRAND = '#0E7A57';

// Brand-green pin for exact (show_map = true) locations. Uses inline style because
// divIcon HTML is injected raw and can't rely on the Tailwind token scan.
const exactIcon = L.divIcon({
  className: 'custom-leaflet-marker',
  html: `
    <div class="flex items-center justify-center w-8 h-8 rounded-full shadow-lg border-2 border-white" style="background-color:${BRAND}">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-white"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
    </div>
  `,
  iconSize: [32, 32],
  iconAnchor: [16, 32],
});

/**
 * Listing-location map. When `showMap` is true the API returned the exact pin and
 * we render a precise marker; otherwise the coordinate is deterministically
 * jittered server-side and we render only a generalized-area circle — the true
 * location is never derivable. Default-exported for the ssr:false dynamic import.
 */
export default function LocationMapView({
  lat,
  lng,
  showMap = false,
}: {
  lat: number;
  lng: number;
  showMap?: boolean;
}) {
  return (
    <MapContainer
      center={[lat, lng]}
      zoom={14}
      scrollWheelZoom={false}
      className="h-full w-full"
      attributionControl={false}
    >
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {showMap ? (
        <Marker position={[lat, lng]} icon={exactIcon} />
      ) : (
        <Circle
          center={[lat, lng]}
          radius={400}
          pathOptions={{ color: BRAND, fillColor: BRAND, fillOpacity: 0.15, weight: 2 }}
        />
      )}
    </MapContainer>
  );
}
