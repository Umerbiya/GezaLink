'use client';

import React, { useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Fix for default marker icon in Leaflet + Next.js
const customIcon = new L.Icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

interface ListingMapPickerProps {
  lat: number | null;
  lng: number | null;
  onChange: (lat: number, lng: number) => void;
}

// Default to Addis Ababa
const DEFAULT_CENTER: [number, number] = [9.0054, 38.7636];

function LocationMarker({ position, setPosition }: { position: L.LatLng | null; setPosition: (p: L.LatLng) => void }) {
  useMapEvents({
    click(e) {
      setPosition(e.latlng);
    },
  });

  return position === null ? null : (
    <Marker position={position} icon={customIcon} />
  );
}

export default function ListingMapPicker({ lat, lng, onChange }: ListingMapPickerProps) {
  const [position, setPosition] = useState<L.LatLng | null>(lat && lng ? new L.LatLng(lat, lng) : null);
  const [mapReady, setMapReady] = useState(false);

  // Hold onChange in a ref so the emit effect below only depends on `position`.
  // Callers commonly pass an inline function (new identity every render); if the
  // effect depended on `onChange` directly, each emit would re-render the parent,
  // produce a fresh onChange, and re-fire the effect — an infinite update loop.
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; });

  useEffect(() => {
    if (position) {
      onChangeRef.current(position.lat, position.lng);
    }
  }, [position]);

  useEffect(() => {
    setMapReady(true);
  }, []);

  if (!mapReady) return <div className="h-64 bg-zinc-900 rounded-lg animate-pulse" />;

  return (
    <div className="h-64 rounded-lg overflow-hidden border border-zinc-800 z-0 relative">
      <MapContainer 
        center={position || DEFAULT_CENTER} 
        zoom={13} 
        scrollWheelZoom={true} 
        style={{ height: '100%', width: '100%' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <LocationMarker position={position} setPosition={setPosition} />
      </MapContainer>
    </div>
  );
}
