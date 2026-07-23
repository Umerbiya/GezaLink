'use client';

import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, Circle } from 'react-leaflet';

/**
 * Approximate-location map. Renders a soft radius circle (not an exact marker)
 * around the listing coordinates — consistent with the platform's anti-leak /
 * privacy stance. Default-exported for the ssr:false dynamic import.
 */
export default function LocationMapView({ lat, lng }: { lat: number; lng: number }) {
  return (
    <MapContainer
      center={[lat, lng]}
      zoom={14}
      scrollWheelZoom={false}
      className="h-full w-full"
      attributionControl={false}
    >
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <Circle
        center={[lat, lng]}
        radius={350}
        pathOptions={{ color: '#0e7a57', fillColor: '#0e7a57', fillOpacity: 0.15, weight: 2 }}
      />
    </MapContainer>
  );
}
