'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMapEvents, useMap } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import L from 'leaflet';
import Link from 'next/link';
import { Building2, Navigation, Crosshair } from 'lucide-react';

import type { MapPin } from '@kiraylink/api/public/map';

// ============================================================================
// ICONS
// ============================================================================

const createCustomIcon = (colorClass: string) => {
  return L.divIcon({
    className: 'custom-leaflet-marker',
    html: `
      <div class="flex items-center justify-center w-8 h-8 rounded-full shadow-lg border-2 border-white ${colorClass}">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-white"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  });
};

const ICONS = {
  tier_1_free: createCustomIcon('bg-orange-500'),
  tier_2_premium: createCustomIcon('bg-amber-500'),
  boosted: createCustomIcon('bg-indigo-600'), // Override if boosted
};

function formatCurrency(val: string, locale: 'en' | 'am' = 'en'): string {
  const num = parseFloat(val);
  const prefix = locale === 'am' ? 'ብር ' : 'ETB ';
  if (isNaN(num)) return `${prefix}0`;
  return `${prefix}${num.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

// ============================================================================
// MAP CONTROLLER (Handles Viewport changes)
// ============================================================================

interface MapEventsProps {
  onBoundsChange: (bounds: { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } }) => void;
}

function MapEvents({ onBoundsChange }: MapEventsProps) {
  const map = useMapEvents({
    moveend: () => {
      const bounds = map.getBounds();
      onBoundsChange({
        sw: { lat: bounds.getSouthWest().lat, lng: bounds.getSouthWest().lng },
        ne: { lat: bounds.getNorthEast().lat, lng: bounds.getNorthEast().lng },
      });
    },
    zoomend: () => {
      const bounds = map.getBounds();
      onBoundsChange({
        sw: { lat: bounds.getSouthWest().lat, lng: bounds.getSouthWest().lng },
        ne: { lat: bounds.getNorthEast().lat, lng: bounds.getNorthEast().lng },
      });
    },
  });

  // Initial trigger
  useEffect(() => {
    const bounds = map.getBounds();
    onBoundsChange({
      sw: { lat: bounds.getSouthWest().lat, lng: bounds.getSouthWest().lng },
      ne: { lat: bounds.getNorthEast().lat, lng: bounds.getNorthEast().lng },
    });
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
        (position) => {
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
          className="flex h-8 w-8 items-center justify-center bg-white text-slate-700 hover:bg-slate-50 hover:text-indigo-600 focus:outline-none"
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

        <MarkerClusterGroup
          chunkedLoading
          maxClusterRadius={40}
          spiderfyOnMaxZoom={true}
        >
          {pins.map((pin) => {
            let icon = ICONS.tier_1_free;
            if (pin.is_boosted) icon = ICONS.boosted;
            else if (pin.listing_tier === 'tier_2_premium') icon = ICONS.tier_2_premium;

            return (
              <Marker
                key={pin.id}
                position={[pin.lat, pin.lng]}
                icon={icon}
              >
                <Popup className="listing-map-popup" closeButton={false} offset={[0, -25]}>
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
                          <span className="rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white shadow-sm">
                            Featured
                          </span>
                        )}
                        {pin.listing_tier === 'tier_2_premium' && (
                          <span className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white shadow-sm">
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
                      <p className="mt-1.5 text-base font-extrabold text-emerald-600">
                        {formatCurrency(pin.price, locale)}
                      </p>
                      
                      <Link 
                        href={`/listings/${pin.id}`}
                        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-slate-800"
                      >
                        View details <Navigation size={12} />
                      </Link>
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}
        </MarkerClusterGroup>
      </MapContainer>

      {/* Loading Overlay */}
      {isLoading && (
        <div className="absolute inset-0 z-[1000] flex items-center justify-center bg-white/40 backdrop-blur-[2px]">
          <div className="rounded-xl bg-white px-4 py-2 shadow-lg flex items-center gap-2">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent"></div>
            <span className="text-sm font-semibold text-slate-700">Searching...</span>
          </div>
        </div>
      )}
    </div>
  );
}
