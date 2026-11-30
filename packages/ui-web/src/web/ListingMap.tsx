'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import Supercluster from 'supercluster';
import Link from 'next/link';
import { Building2, Navigation, Crosshair } from 'lucide-react';
import 'maplibre-gl/dist/maplibre-gl.css';

import type { MapPin } from '@Gezalink/api/public/map';
import { circlePolygon } from './geo';

// OpenFreeMap vector basemap. `positron` is the muted, low-contrast style — it
// keeps the brand pins, price info and area circles readable on top.
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';

// Brand palette (`#0E7A57` primary, `#12936A` accent for boosted). Kept as hex
// literals because marker HTML is injected raw and can't rely on the consuming
// app's Tailwind token scan.
const BRAND = '#0E7A57';
const BRAND_ACCENT = '#12936A';
// Generalized-area radius for anti-leakage (show_map = false) listings, matching
// the mobile discovery map's ~400 m circle.
const AREA_RADIUS_M = 400;

// Default view: Addis Ababa centre, zoom 12.
const CENTER: [number, number] = [38.7469, 9.0227]; // [lng, lat]
const DEFAULT_ZOOM = 12;

// Strip MapLibre's default popup chrome so `PinPopup`'s own card is the only frame.
const POPUP_CSS = `
.listing-map-popup .maplibregl-popup-content{padding:0;background:transparent;box-shadow:none;border-radius:12px}
.listing-map-popup .maplibregl-popup-tip{border-top-color:#fff}
.listing-map-cluster{display:flex;align-items:center;justify-content:center;border-radius:9999px;
  border:2px solid #fff;color:#fff;font:700 12px/1 system-ui,-apple-system,sans-serif;cursor:pointer;
  box-shadow:0 2px 8px rgba(0,0,0,0.25)}
`;

// ============================================================================
// MARKER ELEMENTS
// ============================================================================

function createPinElement(color: string): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cursor = 'pointer';
  el.innerHTML = `
    <div class="flex items-center justify-center w-8 h-8 rounded-full shadow-lg border-2 border-white" style="background-color:${color}">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-white"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
    </div>
  `;
  return el;
}

function createClusterElement(count: number | string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'listing-map-cluster';
  const size = 32 + Math.min(String(count).length * 6, 18);
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.backgroundColor = BRAND;
  el.textContent = String(count);
  return el;
}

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

type Bounds = { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } };

export interface ListingMapProps {
  pins: MapPin[];
  onBoundsChange: (bounds: Bounds) => void;
  isLoading?: boolean;
  locale?: 'en' | 'am';
  /** Control text. The package has no i18n of its own, so the host passes translated strings. */
  labels?: Partial<MapLabels>;
}

export interface MapLabels {
  /** Loading overlay while a search runs. */
  searching: string;
  /** Accessible name and tooltip of the "near me" control. */
  nearMe: string;
}

const DEFAULT_LABELS: MapLabels = { searching: 'Searching…', nearMe: 'Near me' };

type ClusterProps = { pinId: string; isBoosted: boolean };
type PopupState = { pin: MapPin; approximate: boolean };

export default function ListingMap({ pins, onBoundsChange, isLoading, locale = 'en', labels }: ListingMapProps) {
  const text = { ...DEFAULT_LABELS, ...labels };
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const popupNodeRef = useRef<HTMLDivElement | null>(null);
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const clusterRef = useRef<Supercluster<ClusterProps> | null>(null);
  const pinsRef = useRef<MapPin[]>(pins);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const [ready, setReady] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [popup, setPopup] = useState<PopupState | null>(null);

  useEffect(() => { pinsRef.current = pins; }, [pins]);
  useEffect(() => { onBoundsChangeRef.current = onBoundsChange; }, [onBoundsChange]);

  // Lazy, client-only container that MapLibre's Popup owns and React portals into.
  if (!popupNodeRef.current && typeof document !== 'undefined') {
    popupNodeRef.current = document.createElement('div');
  }

  const openPopup = useCallback((pin: MapPin, approximate: boolean, lngLat: [number, number]) => {
    const map = mapRef.current;
    if (!map || !popupRef.current || !popupNodeRef.current) return;
    setPopup({ pin, approximate });
    popupRef.current.setLngLat(lngLat).setDOMContent(popupNodeRef.current).addTo(map);
  }, []);

  const emitBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const b = map.getBounds();
    onBoundsChangeRef.current({
      sw: { lat: b.getSouth(), lng: b.getWest() },
      ne: { lat: b.getNorth(), lng: b.getEast() },
    });
  }, []);

  // Re-cluster the exact (show_map) pins for the current viewport and diff the
  // DOM markers. Clustering that keeps the custom HTML pins can't use MapLibre's
  // native GeoJSON clustering, so Supercluster drives it directly.
  const syncMarkers = useCallback(() => {
    const map = mapRef.current;
    const index = clusterRef.current;
    if (!map || !index) return;

    const b = map.getBounds();
    const bbox: [number, number, number, number] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const zoom = Math.round(map.getZoom());
    const features = index.getClusters(bbox, zoom);
    const keep = new Set<string>();

    for (const f of features) {
      const [lng, lat] = f.geometry.coordinates as [number, number];
      const props = f.properties;

      if ('cluster' in props && props.cluster) {
        const key = `cluster-${props.cluster_id}`;
        keep.add(key);
        if (!markersRef.current.has(key)) {
          const el = createClusterElement(props.point_count_abbreviated);
          el.addEventListener('click', () => {
            const expansionZoom = Math.min(index.getClusterExpansionZoom(props.cluster_id as number), 20);
            map.easeTo({ center: [lng, lat], zoom: expansionZoom });
          });
          markersRef.current.set(
            key,
            new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([lng, lat]).addTo(map),
          );
        }
      } else {
        const pinId = (props as ClusterProps).pinId;
        const key = `pin-${pinId}`;
        keep.add(key);
        if (!markersRef.current.has(key)) {
          const el = createPinElement((props as ClusterProps).isBoosted ? BRAND_ACCENT : BRAND);
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const pin = pinsRef.current.find((p) => p.id === pinId);
            if (pin) openPopup(pin, false, [lng, lat]);
          });
          markersRef.current.set(
            key,
            new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([lng, lat]).addTo(map),
          );
        }
      }
    }

    for (const [key, marker] of markersRef.current) {
      if (!keep.has(key)) {
        marker.remove();
        markersRef.current.delete(key);
      }
    }
  }, [openPopup]);

  // GeoJSON polygon circles for anti-leakage (show_map = false) listings.
  const syncAreaCircles = useCallback(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: pinsRef.current
        .filter((p) => !p.show_map)
        .map((p) => {
          const poly = circlePolygon(p.lng, p.lat, AREA_RADIUS_M);
          poly.properties = { pinId: p.id, lng: p.lng, lat: p.lat };
          return poly;
        }),
    };

    const source = map.getSource('area-circles') as GeoJSONSource | undefined;
    if (source) {
      source.setData(data);
      return;
    }

    map.addSource('area-circles', { type: 'geojson', data });
    map.addLayer({
      id: 'area-fill',
      type: 'fill',
      source: 'area-circles',
      paint: { 'fill-color': BRAND, 'fill-opacity': 0.15 },
    });
    map.addLayer({
      id: 'area-line',
      type: 'line',
      source: 'area-circles',
      paint: { 'line-color': BRAND, 'line-width': 2 },
    });
    map.on('click', 'area-fill', (e) => {
      const feat = e.features?.[0];
      if (!feat) return;
      const pinId = feat.properties?.pinId as string;
      const pin = pinsRef.current.find((p) => p.id === pinId);
      if (pin) openPopup(pin, true, [feat.properties?.lng as number, feat.properties?.lat as number]);
    });
    map.on('mouseenter', 'area-fill', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'area-fill', () => { map.getCanvas().style.cursor = ''; });
  }, [openPopup]);

  const handleLocate = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setIsLocating(true);
    const flyToAddis = () => { map.flyTo({ center: CENTER, zoom: DEFAULT_ZOOM, duration: 1500 }); setIsLocating(false); };
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          map.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14, duration: 1500 });
          setIsLocating(false);
        },
        flyToAddis,
        { timeout: 5000 },
      );
    } else {
      flyToAddis();
    }
  }, []);

  // ---- Map lifecycle (mount once) ----
  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: CENTER,
      zoom: DEFAULT_ZOOM,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    popupRef.current = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: true,
      offset: 24,
      maxWidth: '260px',
      className: 'listing-map-popup',
    });
    popupRef.current.on('close', () => setPopup(null));

    const handleMoveEnd = () => {
      emitBounds();
      syncMarkers();
    };

    map.on('load', () => {
      clusterRef.current = buildClusterIndex(pinsRef.current);
      syncAreaCircles();
      syncMarkers();
      emitBounds();
      setReady(true);
      map.on('moveend', handleMoveEnd);
    });

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();
      popupRef.current?.remove();
      popupRef.current = null;
      map.remove();
      mapRef.current = null;
      clusterRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- React to new search results ----
  useEffect(() => {
    if (!ready) return;
    clusterRef.current = buildClusterIndex(pins);
    syncMarkers();
    syncAreaCircles();
    // Close a popup whose pin is no longer in the result set.
    setPopup((cur) => (cur && !pins.some((p) => p.id === cur.pin.id) ? (popupRef.current?.remove(), null) : cur));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins, ready]);

  const overlay = useMemo(
    () =>
      isLoading ? (
        <div
          role="status"
          className="absolute inset-0 z-[calc(var(--z-map-ui,20)+1)] flex items-center justify-center bg-white/40 backdrop-blur-[2px]"
        >
          <div className="rounded-xl bg-white px-4 py-2 shadow-lg flex items-center gap-2">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#0E7A57] border-t-transparent" aria-hidden />
            <span className="text-sm font-semibold text-slate-700">{text.searching}</span>
          </div>
        </div>
      ) : null,
    [isLoading, text.searching],
  );

  return (
    <div className="relative h-full w-full z-0">
      <style>{POPUP_CSS}</style>
      <div ref={containerRef} className="h-full w-full outline-none [&_.maplibregl-map]:h-full" />

      {/* "Near me" — sits below the zoom control. */}
      <div className="absolute right-2 top-[92px] z-(--z-map-ui)">
        <button
          type="button"
          onClick={handleLocate}
          className="flex size-10 items-center justify-center rounded bg-white text-slate-700 shadow-md outline-none hover:bg-slate-50 hover:text-[#0E7A57] focus-visible:ring-[3px] focus-visible:ring-[#0E7A57]/60 disabled:opacity-60"
          title={text.nearMe}
          aria-label={text.nearMe}
          disabled={isLocating}
        >
          <Crosshair size={18} className={isLocating ? 'animate-spin' : ''} aria-hidden />
        </button>
      </div>

      {overlay}

      {popup && popupNodeRef.current
        ? createPortal(
            <PinPopup pin={popup.pin} locale={locale} approximate={popup.approximate} />,
            popupNodeRef.current,
          )
        : null}
    </div>
  );
}

function buildClusterIndex(pins: MapPin[]): Supercluster<ClusterProps> {
  const index = new Supercluster<ClusterProps>({ radius: 40, maxZoom: 16 });
  index.load(
    pins
      .filter((p) => p.show_map)
      .map((p) => ({
        type: 'Feature' as const,
        properties: { pinId: p.id, isBoosted: !!p.is_boosted },
        geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] as [number, number] },
      })),
  );
  return index;
}
