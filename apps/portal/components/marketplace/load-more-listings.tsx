'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, RotateCw } from 'lucide-react';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { Button } from '@/components/ui/button';
import { loadMoreListings } from '@/src/app/[locale]/(public)/listings/actions';
import {
  createFeedLoader,
  FEED_CACHE_MAX_ITEMS,
  showEndOfResults,
  type FeedLoader,
  type FeedSnapshot,
} from '@/lib/feed-loader';
import type { PropertyCardData, SearchFilters } from '@/lib/marketplace-types';

/** Loaded pages are kept per query so Back from a listing lands where the visitor left. */
const CACHE_TTL_MS = 10 * 60 * 1000;
/** The next page is asked for while it is still this far below the viewport, so it is usually there before the visitor is. */
const PREFETCH_MARGIN = '900px 0px';
/** Bumped when the page size or the item shape changes, so a stored list from an older build is never restored. */
const CACHE_VERSION = 'v2';

interface Cached {
  items: PropertyCardData[];
  cursor: string | null;
  pages: number;
  scrollY: number;
  at: number;
}

function readCache(key: string): Cached | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const c = JSON.parse(raw) as Cached;
    return Array.isArray(c.items) && c.items.length > 0 && Date.now() - c.at < CACHE_TTL_MS ? c : null;
  } catch {
    return null;
  }
}

function idleSnapshot(cursor: string | null): FeedSnapshot<PropertyCardData> {
  return { items: [], cursor, status: 'idle', pages: 0 };
}

/**
 * The rest of the results page. The server renders the first page (12 listings); this appends the next ones as the visitor scrolls.
 *
 * The next page is fetched while the sentinel is still {@link PREFETCH_MARGIN} below the viewport and appended to the list (nothing
 * already shown is replaced), with a quiet spinner while it is on its way. The paging rules (one request at a time, no listing twice,
 * nothing stale) are `lib/feed-loader.ts`. A failed page stops the loading and offers Retry; the end of the results says so. The
 * parent keys this on the filters, so a new query starts from a clean slate and a page still in flight for the old one is discarded.
 */
export function LoadMoreListings({
  filters,
  initialCursor,
  initialIds,
  initialCount,
  total,
}: {
  filters: SearchFilters;
  initialCursor: string | null;
  /** The listings the server already rendered (Premium strip included): none of them is appended again. */
  initialIds: string[];
  /** How many results the server already rendered. */
  initialCount: number;
  total: number;
}) {
  const t = useTranslations('common');
  const tList = useTranslations('listings');
  const tErrors = useTranslations('errors');
  const [snap, setSnap] = useState<FeedSnapshot<PropertyCardData>>(() => idleSnapshot(initialCursor));
  const loader = useRef<FeedLoader<PropertyCardData> | null>(null);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const scrollY = useRef(0);
  const cacheKey = `Gezalink_results:${CACHE_VERSION}:${JSON.stringify(filters)}`;

  // The loader is made after mount: Back from a listing remounts this component with no pages, and what the visitor had loaded (and
  // where they had scrolled to) is in this tab's session storage, which the server render cannot see.
  useEffect(() => {
    const cached = readCache(cacheKey);
    const next = createFeedLoader<PropertyCardData>({
      fetchPage: (cursor) => loadMoreListings(filters, cursor),
      onChange: setSnap,
      cursor: cached ? cached.cursor : initialCursor,
      knownIds: initialIds,
      items: cached?.items,
      pages: cached?.pages,
    });
    loader.current = next;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- session storage only exists after mount; the server render has no pages to restore
    setSnap(next.snapshot());
    if (cached) requestAnimationFrame(() => window.scrollTo({ top: cached.scrollY }));
    return () => {
      next.dispose();
      loader.current = null;
    };
    // The parent remounts this on a new query, so the inputs are fixed for this instance's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  useEffect(() => {
    const onScroll = () => {
      scrollY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Persist after each page, and the scroll position as the page is left. A list past the cap is not saved: the last entry that fit
  // stays, so Back restores a long list up to there rather than filling the tab's storage.
  const { items, cursor, pages, status } = snap;
  useEffect(() => {
    if (items.length === 0 || items.length > FEED_CACHE_MAX_ITEMS) return;
    const save = () => {
      try {
        const c: Cached = { items, cursor, pages, scrollY: scrollY.current, at: Date.now() };
        sessionStorage.setItem(cacheKey, JSON.stringify(c));
      } catch {
        /* storage full or blocked: Back simply starts from the first page */
      }
    };
    save();
    window.addEventListener('pagehide', save);
    return () => {
      save();
      window.removeEventListener('pagehide', save);
    };
  }, [items, cursor, pages, cacheKey]);

  const loadMore = useCallback(() => {
    void loader.current?.load();
  }, []);

  // Infinite scroll. The observer is made again after every page: a page that leaves the sentinel in view (a tall window, a short
  // page) reports the intersection afresh, so the list keeps loading until it has filled the screen and the margin below it.
  const auto = status === 'idle' && cursor !== null;
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !auto) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore();
      },
      { rootMargin: PREFETCH_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [auto, loadMore, pages]);

  const loaded = Math.min(initialCount + items.length, total);

  return (
    <>
      {items.length > 0 && (
        <div className="mt-5">
          <PropertyGrid items={items} priorityCount={0} headingLevel="h2" deferOffscreen />
        </div>
      )}

      {/* Always mounted while there is more, so the observer has a node to watch from the first render. */}
      {cursor !== null && <div ref={sentinel} aria-hidden className="h-px w-full" />}

      {status === 'loading' && (
        <div className="mt-6 flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground" aria-busy="true">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          <span>{t('loadingMore')}</span>
        </div>
      )}

      {status === 'error' && (
        <div role="alert" className="mt-8 flex flex-col items-center gap-3 text-center">
          <p className="text-sm text-muted-foreground">{t('loadMoreError')}</p>
          <Button type="button" onClick={loadMore} variant="outline" size="md" shape="pill">
            <RotateCw /> {tErrors('retry')}
          </Button>
        </div>
      )}

      {showEndOfResults(snap) && (
        <p className="mt-10 text-center text-sm text-muted-foreground" data-testid="end-of-results">
          {tList('endOfResults', { total: loaded })}
        </p>
      )}

      {/* Only the count changes between loads, so announce that, not the whole grid. */}
      <p className="sr-only" role="status" aria-live="polite">
        {items.length > 0 ? tList('loadedOf', { loaded, total }) : ''}
      </p>
    </>
  );
}
