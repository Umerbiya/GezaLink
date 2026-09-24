'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { List, Map as MapIcon, SearchX } from 'lucide-react';
import { parseSearchFilters } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import { PropertyCard } from '@/components/marketplace/property-card';
import { PropertyCardSkeleton } from '@/components/marketplace/skeletons';
import { SearchBar } from '@/components/marketplace/search-bar';
import { TypeChips } from '@/components/marketplace/type-chips';
import { FilterSheet } from '@/components/marketplace/filter-sheet';
import { FilterChips } from '@/components/marketplace/filter-chips';
import { SortMenu } from '@/components/marketplace/sort-menu';
import { SaveSearchButton } from '@/components/marketplace/save-search-button';
import { Link } from '@/i18n/navigation';
import { fetchMapView } from './actions';
import type { MapPin } from '@Gezalink/api/public/map';
import type { PropertyCardData } from '@/lib/marketplace-types';

const ListingMap = dynamic(() => import('@Gezalink/ui-web/web/ListingMap'), {
  ssr: false,
  loading: () => (
    <div className="grid h-full w-full place-items-center bg-muted text-sm text-muted-foreground">Loading map…</div>
  ),
});

type Bounds = { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } };

/**
 * Split-view map search (Airbnb/Zillow pattern): a scrollable grid of property
 * cards beside an interactive map, both driven by the map's current viewport.
 * By default results refresh on every pan/zoom; users can pause that and redo the
 * search manually via "Search this area". On mobile, a floating pill toggles
 * between the full-width list and a full-screen map.
 */
export function MapView() {
  const tErrors = useTranslations('errors');
  const locale = useLocale() as 'en' | 'am';
  const searchParams = useSearchParams();

  const [pins, setPins] = useState<MapPin[]>([]);
  const [listings, setListings] = useState<PropertyCardData[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [autoSearch, setAutoSearch] = useState(true);
  const [showRedo, setShowRedo] = useState(false);
  const [view, setView] = useState<'list' | 'map'>('list');

  // Last viewport reported by the map — used to redo the search after a filter
  // change or when the user re-enables auto / taps "Search this area".
  const lastBoundsRef = useRef<Bounds | null>(null);
  const didMountRef = useRef(false);

  const runSearch = useCallback(
    async (bounds: Bounds) => {
      setLoading(true);
      try {
        const filters = parseSearchFilters(searchParams);
        const res = await fetchMapView(bounds, filters);
        setPins(res.pins);
        setListings(res.listings);
        setTotal(res.total);
        setShowRedo(false);
      } catch {
        /* keep last results on transient error */
      } finally {
        setLoading(false);
        setHasSearched(true);
      }
    },
    [searchParams],
  );

  const onBoundsChange = useCallback(
    (bounds: Bounds) => {
      lastBoundsRef.current = bounds;
      if (autoSearch) {
        runSearch(bounds);
      } else {
        setShowRedo(true);
      }
    },
    [autoSearch, runSearch],
  );

  // Filter/sort/search-term changes come in through the URL; re-run against the
  // current viewport (skip the initial render — the map's own mount fires first).
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    if (lastBoundsRef.current) runSearch(lastBoundsRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleToggleAuto = () => {
    setAutoSearch((prev) => {
      const next = !prev;
      if (next && lastBoundsRef.current) runSearch(lastBoundsRef.current);
      return next;
    });
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col lg:flex-row">
      {/* ---- List column ---- */}
      <div
        className={cn(
          'flex w-full flex-col lg:w-[46%] lg:border-r lg:border-border xl:w-[40%]',
          view === 'map' && 'hidden lg:flex',
        )}
      >
        {/* Sticky toolbar */}
        <div className="shrink-0 space-y-3 border-b border-border bg-background px-4 py-3">
          <SearchBar />
          <TypeChips />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FilterSheet />
              <p className="text-sm text-muted-foreground">
                {hasSearched
                  ? tErrors('resultsInArea', { count: total })
                  : tErrors('searchingArea')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <SaveSearchButton />
              <SortMenu />
            </div>
          </div>
          <FilterChips />
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {loading && listings.length === 0 ? (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <PropertyCardSkeleton key={i} />
              ))}
            </div>
          ) : hasSearched && listings.length === 0 ? (
            <div className="grid place-items-center rounded-xl border border-dashed border-border py-20 text-center">
              <SearchX className="size-10 text-muted-foreground" />
              <p className="mt-4 text-lg font-medium">{tErrors('noListingsInArea')}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {tErrors('noListingsInAreaBody')}
              </p>
              <Link href="/listings" className="mt-3 text-sm font-medium text-primary hover:underline">
                {tErrors('browseAllListings')}
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              {listings.map((item, i) => (
                <PropertyCard key={item.id} data={item} priority={i < 4} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ---- Map column ---- */}
      <div className={cn('relative flex-1', view === 'list' && 'hidden lg:block')}>
        <ListingMap pins={pins} onBoundsChange={onBoundsChange} isLoading={loading} locale={locale} />

        {/* Search-as-I-move controls (top-center overlay) */}
        <div className="pointer-events-none absolute inset-x-0 top-3 z-[500] flex flex-col items-center gap-2">
          {!autoSearch && showRedo && (
            <button
              onClick={() => lastBoundsRef.current && runSearch(lastBoundsRef.current)}
              className="pointer-events-auto rounded-full bg-foreground px-4 py-2 text-sm font-semibold text-background shadow-lg transition-transform hover:scale-[1.02]"
            >
              Search this area
            </button>
          )}
          <label className="pointer-events-auto flex cursor-pointer items-center gap-2 rounded-full border border-border bg-background/95 px-3 py-1.5 text-xs font-medium shadow-md backdrop-blur">
            <input
              type="checkbox"
              checked={autoSearch}
              onChange={handleToggleAuto}
              className="size-3.5 accent-[var(--brand,#0E7A57)]"
            />
            Search as I move the map
          </label>
        </div>
      </div>

      {/* ---- Mobile list/map toggle ---- */}
      <button
        onClick={() => setView((v) => (v === 'list' ? 'map' : 'list'))}
        className="fixed bottom-6 left-1/2 z-[600] flex -translate-x-1/2 items-center gap-2 rounded-full bg-foreground px-5 py-3 text-sm font-semibold text-background shadow-xl lg:hidden"
      >
        {view === 'list' ? (
          <>
            <MapIcon className="size-4" /> Map
          </>
        ) : (
          <>
            <List className="size-4" /> List
          </>
        )}
      </button>
    </div>
  );
}
