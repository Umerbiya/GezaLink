'use client';

import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

// OpenFreeMap `positron` vector base.
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';

interface ListingMapPickerProps {
  lat: number | null;
  lng: number | null;
  onChange: (lat: number, lng: number) => void;
}

// Default to Addis Ababa
const DEFAULT_CENTER: [number, number] = [38.7636, 9.0054]; // [lng, lat]

export default function ListingMapPicker({ lat, lng, onChange }: ListingMapPickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // Hold onChange in a ref so the map effect never depends on it. Callers commonly
  // pass an inline function (new identity every render); depending on it directly
  // would tear down and rebuild the map on every parent render.
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; });

  useEffect(() => {
    setMapReady(true);
  }, []);

  useEffect(() => {
    if (!mapReady || !containerRef.current) return;

    const hasInitial = lat != null && lng != null;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: hasInitial ? [lng as number, lat as number] : DEFAULT_CENTER,
      zoom: 13,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    const place = (nextLng: number, nextLat: number, emit = true) => {
      if (markerRef.current) {
        markerRef.current.setLngLat([nextLng, nextLat]);
      } else {
        const marker = new maplibregl.Marker({ draggable: true })
          .setLngLat([nextLng, nextLat])
          .addTo(map);
        marker.on('dragend', () => {
          const p = marker.getLngLat();
          onChangeRef.current(p.lat, p.lng);
        });
        markerRef.current = marker;
      }
      if (emit) onChangeRef.current(nextLat, nextLng);
    };

    if (hasInitial) place(lng as number, lat as number, false);

    map.on('click', (e) => place(e.lngLat.lng, e.lngLat.lat));

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // Rebuild only when the picker (re)mounts; live updates go through `place`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady]);

  if (!mapReady) return <div className="h-64 bg-card rounded-lg animate-pulse" />;

  return (
    <div className="h-64 rounded-lg overflow-hidden border border-border z-0 relative">
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
