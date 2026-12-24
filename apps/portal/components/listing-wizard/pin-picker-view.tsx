'use client';

import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import { followMapTheme, mapStyleUrl } from '@Gezalink/ui-web/web/map-theme';
import 'maplibre-gl/dist/maplibre-gl.css';

import { DEFAULT_MAP_CENTER } from '@/lib/listing-wizard';


/**
 * The wizard's location pin: click the map to place it, drag it to adjust. Default-exported for the ssr:false dynamic import
 * (maplibre needs `window`). The coordinates stay in the form; buyers see only a generalized area, never the pin (the S2.4
 * obfuscation in `mobile_listings`, and `show_map` stays false).
 */
export default function PinPickerView({
  lat,
  lng,
  onChange,
}: {
  lat: number | null;
  lng: number | null;
  onChange: (lat: number, lng: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const emit = useRef(onChange);
  useEffect(() => {
    emit.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!container.current) return;
    const start = lat !== null && lng !== null ? { lat, lng } : DEFAULT_MAP_CENTER;
    const m = new maplibregl.Map({
      container: container.current,
      style: mapStyleUrl(),
      center: [start.lng, start.lat],
      zoom: lat !== null ? 15 : 11,
      attributionControl: { compact: true },
    });
    map.current = m;
    const stopFollowingTheme = followMapTheme(m);
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    const place = (la: number, ln: number) => {
      if (!marker.current) {
        marker.current = new maplibregl.Marker({ draggable: true, color: '#0E7A57' }).setLngLat([ln, la]).addTo(m);
        marker.current.on('dragend', () => {
          const p = marker.current!.getLngLat();
          emit.current(p.lat, p.lng);
        });
      } else {
        marker.current.setLngLat([ln, la]);
      }
    };
    if (lat !== null && lng !== null) place(lat, lng);
    m.on('click', (e) => {
      place(e.lngLat.lat, e.lngLat.lng);
      emit.current(e.lngLat.lat, e.lngLat.lng);
    });
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(container.current);
    return () => {
      stopFollowingTheme();
      ro.disconnect();
      marker.current = null;
      m.remove();
    };
    // The map is created once; later pin changes below move the marker without rebuilding it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (lat === null || lng === null) {
      marker.current?.remove();
      marker.current = null;
    } else if (marker.current) {
      marker.current.setLngLat([lng, lat]);
    }
  }, [lat, lng]);

  return <div ref={container} className="h-full w-full" />;
}
