'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, List, Map as MapIcon, RotateCw, SearchX } from 'lucide-react';
import { parseSearchFilters } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import type { Bounds } from '@/lib/search-filters-schema';
import { PropertyCard } from '@/components/marketplace/property-card';
import { PropertyCardSkeleton } from '@/components/marketplace/skeletons';
import { SearchBar } from '@/components/marketplace/search-bar';
import { TypeChips } from '@/components/marketplace/type-chips';
import { FilterSheet } from '@/components/marketplace/filter-sheet';
import { FilterChips } from '@/components/marketplace/filter-chips';
import { SortMenu } from '@/components/marketplace/sort-menu';
import { SaveSearchButton } from '@/components/marketplace/save-search-button';
import { MapLoading } from '@/components/marketplace/map-loading';
import { EmptyState } from '@/components/marketplace/page-shell';
import { ctaVariants } from '@/components/marketplace/cta';
import { Link } from '@/i18n/navigation';
import { fetchMapView } from './actions';
import type { MapPin } from '@Gezalink/api/public/map';
import type { PropertyCardData } from '@/lib/marketplace-types';

const ListingMap = dynamic(() => import('@Gezalink/ui-web/web/ListingMap'), {
  ssr: false,
  loading: () => <MapLoading />,
});

/**
 * Split-view map search (Airbnb/Zillow pattern): a scrollable grid of property
 * cards beside an interactive map, both driven by the map's current viewport.
 * By default results refresh on every pan/zoom; users can pause that and redo the
 * search manually via "Search this area". On mobile, a floating pill toggles
 * between the full-width list and a full-screen map.
 *
 * A failed fetch keeps the last good results and shows an inline alert with a
 * retry, so a network blip is never mistaken for "no listings here" (audit A7).
 */
export function MapView() {
  const t = useTranslations('map');
  const tErrors = useTranslations('errors');
  const locale = useLocale() as 'en' | 'am';
  const searchParams = useSearchParams();

  const [pins, setPins] = useState<MapPin[]>([]);
  const [listings, setListings] = useState<PropertyCardData[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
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
        setFailed(false);
        setHasSearched(true);
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    [searchParams],
  );

  const retry = () => {
    if (lastBoundsRef.current) runSearch(lastBoundsRef.current);
  };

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
    <div className="flex h-[calc(100dvh-4rem)] flex-col lg:flex-row">
      <h1 className="sr-only">{t('title')}</h1>

      {/* ---- List column ---- */}
      <section
        aria-label={t('listRegion')}
        className={cn(
          'flex w-full min-h-0 flex-col lg:w-[46%] lg:border-r lg:border-border xl:w-[40%]',
          view === 'map' && 'hidden lg:flex',
        )}
      >
        <div className="shrink-0 space-y-3 border-b border-border bg-background/95 px-4 py-4 backdrop-blur sm:px-5">
          <SearchBar />
          <TypeChips />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <FilterSheet />
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {hasSearched ? tErrors('resultsInArea', { count: total }) : tErrors('searchingArea')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <SaveSearchButton />
              <SortMenu />
            </div>
          </div>
          <FilterChips />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 pb-24 sm:px-5 lg:pb-5">
          {failed && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-3 rounded-xl border border-danger/25 bg-danger-bg p-4 text-sm"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">{t('loadError')}</p>
                <p className="mt-0.5 text-muted-foreground">{tErrors('genericErrorBody')}</p>
              </div>
              <button type="button" onClick={retry} className={ctaVariants({ variant: 'outline', size: 'sm' })}>
                <RotateCw /> {tErrors('retry')}
              </button>
            </div>
          )}

          {!hasSearched && !failed ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2" aria-busy="true">
              {Array.from({ length: 6 }).map((_, i) => (
                <PropertyCardSkeleton key={i} />
              ))}
            </div>
          ) : hasSearched && listings.length === 0 ? (
            <EmptyState
              icon={SearchX}
              tone="muted"
              title={tErrors('noListingsInArea')}
              body={tErrors('noListingsInAreaBody')}
              action={
                <Link href="/listings" className={ctaVariants({ variant: 'outline', size: 'sm' })}>
                  {tErrors('browseAllListings')}
                </Link>
              }
            />
          ) : (
            <div
              className={cn(
                'grid grid-cols-1 gap-5 transition-opacity sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2',
                loading && 'opacity-60',
              )}
            >
              {listings.map((item, i) => (
                <PropertyCard key={item.id} data={item} priority={i < 4} />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ---- Map column ---- */}
      <section
        aria-label={t('mapRegion')}
        className={cn('relative min-h-0 flex-1', view === 'list' && 'hidden lg:block')}
      >
        <ListingMap pins={pins} onBoundsChange={onBoundsChange} isLoading={loading} locale={locale} />

        {/* Search-as-I-move controls (top-center overlay) */}
        <div className="pointer-events-none absolute inset-x-0 top-3 z-[500] flex flex-col items-center gap-2 px-4">
          {!autoSearch && showRedo && (
            <button
              type="button"
              onClick={retry}
              className={ctaVariants({ size: 'sm', className: 'pointer-events-auto shadow-lg' })}
            >
              {t('searchArea')}
            </button>
          )}
          <label className="pointer-events-auto flex cursor-pointer items-center gap-2 rounded-full border border-border bg-card/95 px-3.5 py-2 text-xs font-medium text-card-foreground shadow-md backdrop-blur">
            <input type="checkbox" checked={autoSearch} onChange={handleToggleAuto} className="size-3.5 accent-brand" />
            {t('searchAsMove')}
          </label>
        </div>
      </section>

      {/* ---- Mobile list/map toggle ---- */}
      <button
        type="button"
        onClick={() => setView((v) => (v === 'list' ? 'map' : 'list'))}
        aria-pressed={view === 'map'}
        className={ctaVariants({
          size: 'md',
          className:
            'fixed bottom-6 left-1/2 z-[600] -translate-x-1/2 bg-foreground text-background shadow-xl hover:bg-foreground/90 lg:hidden',
        })}
      >
        {view === 'list' ? (
          <>
            <MapIcon aria-hidden /> {t('showMap')}
          </>
        ) : (
          <>
            <List aria-hidden /> {t('showList')}
          </>
        )}
      </button>
    </div>
  );
}
