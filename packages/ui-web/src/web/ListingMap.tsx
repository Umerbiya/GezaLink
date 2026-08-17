'use client';

import { useState, useEffect, useCallback } from 'react';
import { MapContainer, TileLayer, Marker, Circle, Popup, useMapEvents, useMap } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import L from 'leaflet';
import Link from 'next/link';
import { Building2, Navigation, Crosshair } from 'lucide-react';
import 'leaflet/dist/leaflet.css';

import type { MapPin } from '@Gezalink/api/public/map';

// Brand palette (`#0E7A57` primary, `#12936A` accent for boosted). Kept as hex
// literals because divIcon HTML is injected raw and can't rely on the consuming
// app's Tailwind token scan.
const BRAND = '#0E7A57';
const BRAND_ACCENT = '#12936A';
// Generalized-area radius for anti-leakage (show_map = false) listings, matching
// the mobile discovery map's ~400 m circle.
const AREA_RADIUS_M = 400;

// ============================================================================
// ICONS
// ============================================================================

const createCustomIcon = (color: string) => {
  return L.divIcon({
    className: 'custom-leaflet-marker',
    html: `
      <div class="flex items-center justify-center w-8 h-8 rounded-full shadow-lg border-2 border-white" style="background-color:${color}">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-white"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  });
};

const ICONS = {
  default: createCustomIcon(BRAND),
  boosted: createCustomIcon(BRAND_ACCENT), // Override if boosted
};

// Compact, scannable pin price mirroring the mobile map (`30M ETB`, `129.5K ETB/mo`).
// Abbreviates locally (ui-web has no core-sdk dep) but to the same spec as
// `@Gezalink/core-sdk` `formatEtbCompact`; keeps the locale-aware ETB/ብር symbol.
function abbreviate(value: number): string {
  const trim = (n: number) => Number(n.toFixed(1)).toString();
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${trim(value / 1_000_000)}M`;
  if (abs >= 1_000) return `${trim(value / 1_000)}K`;
  return Math.round(value).toLocaleString('en-US');
}

function formatCurrency(val: string, purpose: string, locale: 'en' | 'am' = 'en'): string {
  const num = parseFloat(val);
  const symbol = locale === 'am' ? 'ብር' : 'ETB';
  const amount = isNaN(num) ? '0' : abbreviate(num);
  const suffix = purpose === 'rent' ? '/mo' : '';
  return `${amount} ${symbol}${suffix}`;
}

// ============================================================================
// MAP CONTROLLER (Handles Viewport changes)
// ============================================================================

interface MapEventsProps {
  onBoundsChange: (bounds: { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } }) => void;
}

function MapEvents({ onBoundsChange }: MapEventsProps) {
  const updateBounds = useCallback((map: L.Map) => {
    const b = map.getBounds();
    onBoundsChange({
      sw: { lat: b.getSouthWest().lat, lng: b.getSouthWest().lng },
      ne: { lat: b.getNorthEast().lat, lng: b.getNorthEast().lng },
    });
  }, [onBoundsChange]);

  const map = useMapEvents({
    moveend: () => updateBounds(map),
    zoomend: () => updateBounds(map),
  });

  // Initial trigger only on mount
  useEffect(() => {
    updateBounds(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

function GeolocationControl() {
  const map = useMap();
  const [isLocating, setIsLocating] = useState(false);

  const handleLocate = () => {
    setIsLocating(true);
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (position: GeolocationPosition) => {
          map.flyTo([position.coords.latitude, position.coords.longitude], 14, { duration: 1.5 });
          setIsLocating(false);
        },
        () => {
          // Fallback to Addis Ababa
          map.flyTo([9.0227, 38.7469], 12, { duration: 1.5 });
          setIsLocating(false);
        },
        { timeout: 5000 }
      );
    } else {
      map.flyTo([9.0227, 38.7469], 12, { duration: 1.5 });
      setIsLocating(false);
    }
  };

  return (
    <div className="leaflet-top leaflet-right mt-20 mr-2 z-[400] relative">
      <div className="leaflet-control leaflet-bar border-none shadow-md">
        <button
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleLocate(); }}
          className="flex h-8 w-8 items-center justify-center bg-white text-slate-700 hover:bg-slate-50 hover:text-[#0E7A57] focus:outline-none"
          title="Near me"
          disabled={isLocating}
        >
          <Crosshair size={18} className={isLocating ? 'animate-spin' : ''} />
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// POPUP
// ============================================================================

function PinPopup({ pin, locale, approximate }: { pin: MapPin; locale: 'en' | 'am'; approximate?: boolean }) {
  return (
    <div className="w-[240px] overflow-hidden rounded-xl bg-white shadow-lg flex flex-col p-0">
      <div className="relative h-[140px] w-full bg-slate-100">
        {pin.primary_image_url ? (
          <img
            src={pin.primary_image_url}
            alt={pin.title}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-slate-400">
            <Building2 size={24} />
          </div>
        )}
        <div className="absolute top-2 left-2 flex flex-col gap-1.5">
          {pin.is_boosted && (
            <span
              className="rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white shadow-sm"
              style={{ backgroundColor: BRAND_ACCENT }}
            >
              Featured
            </span>
          )}
          {pin.listing_tier === 'tier_2_premium' && (
            <span className="rounded bg-slate-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white shadow-sm">
              Premium
            </span>
          )}
        </div>
      </div>

      <div className="p-3">
        <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
          {pin.property_type}
        </p>
        <h3 className="mt-1 line-clamp-1 text-sm font-bold text-slate-900">
          {pin.title}
        </h3>
        <p className="mt-1.5 text-base font-extrabold" style={{ color: BRAND }}>
          {formatCurrency(pin.price, pin.purpose, locale)}
        </p>
        {approximate && (
          <p className="mt-1 text-[11px] font-medium text-slate-500">
            Approximate area — exact location shared after you connect.
          </p>
        )}

        <Link
          href={`/listings/${pin.id}`}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-slate-800"
        >
          View details <Navigation size={12} />
        </Link>
      </div>
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export interface ListingMapProps {
  pins: MapPin[];
  onBoundsChange: (bounds: { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } }) => void;
  isLoading?: boolean;
  locale?: 'en' | 'am';
}

export default function ListingMap({ pins, onBoundsChange, isLoading, locale = 'en' }: ListingMapProps) {
  // Default to Addis Ababa center
  const center: [number, number] = [9.0227, 38.7469];

  return (
    <div className="relative h-full w-full z-0">
      <MapContainer
        center={center}
        zoom={12}
        scrollWheelZoom={true}
        className="h-full w-full outline-none"
        zoomControl={true}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <MapEvents onBoundsChange={onBoundsChange} />
        <GeolocationControl />

        {/* Exact markers (show_map = true) cluster together. */}
        <MarkerClusterGroup
          chunkedLoading
          maxClusterRadius={40}
          spiderfyOnMaxZoom={true}
        >
          {pins.filter((p) => p.show_map).map((pin) => (
            <Marker
              key={pin.id}
              position={[pin.lat, pin.lng]}
              icon={pin.is_boosted ? ICONS.boosted : ICONS.default}
            >
              <Popup className="listing-map-popup" closeButton={false} offset={[0, -25]}>
                <PinPopup pin={pin} locale={locale} />
              </Popup>
            </Marker>
          ))}
        </MarkerClusterGroup>

        {/* Anti-leakage listings (show_map = false) render a generalized-area
            circle around a jittered center — never an exact marker. */}
        {pins.filter((p) => !p.show_map).map((pin) => (
          <Circle
            key={pin.id}
            center={[pin.lat, pin.lng]}
            radius={AREA_RADIUS_M}
            pathOptions={{ color: BRAND, fillColor: BRAND, fillOpacity: 0.15, weight: 2 }}
          >
            <Popup className="listing-map-popup" closeButton={false}>
              <PinPopup pin={pin} locale={locale} approximate />
            </Popup>
          </Circle>
        ))}
      </MapContainer>

      {/* Loading Overlay */}
      {isLoading && (
        <div className="absolute inset-0 z-[1000] flex items-center justify-center bg-white/40 backdrop-blur-[2px]">
          <div className="rounded-xl bg-white px-4 py-2 shadow-lg flex items-center gap-2">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#0E7A57] border-t-transparent"></div>
            <span className="text-sm font-semibold text-slate-700">Searching...</span>
          </div>
        </div>
      )}
    </div>
  );
}
