'use client';

import 'leaflet/dist/leaflet.css';
import dynamic from 'next/dynamic';
import { useCallback, useState } from 'react';
import { useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { parseSearchFilters } from '@/lib/search-params';
import { fetchMapPins } from './actions';
import type { MapPin } from '@Gezalink/api/public/map';

const ListingMap = dynamic(() => import('@Gezalink/ui-web/web/ListingMap'), {
  ssr: false,
  loading: () => <div className="grid h-full w-full place-items-center bg-muted text-sm text-muted-foreground">Loading map…</div>,
});

type Bounds = { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } };

/**
 * Full-screen map search. Refetches pins on every viewport change (debounced by
 * the map's own moveend). Marker clustering + draw-to-search land in P4.
 */
export function MapView() {
  const locale = useLocale() as 'en' | 'am';
  const searchParams = useSearchParams();
  const [pins, setPins] = useState<MapPin[]>([]);
  const [loading, setLoading] = useState(false);

  const onBoundsChange = useCallback(
    async (bounds: Bounds) => {
      setLoading(true);
      try {
        const filters = parseSearchFilters(searchParams);
        setPins(await fetchMapPins(bounds, filters));
      } catch {
        /* keep last pins on transient error */
      } finally {
        setLoading(false);
      }
    },
    [searchParams],
  );

  return (
    <div className="h-[calc(100vh-4rem)] w-full">
      <ListingMap pins={pins} onBoundsChange={onBoundsChange} isLoading={loading} locale={locale} />
    </div>
  );
}
