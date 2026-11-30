'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RotateCw } from 'lucide-react';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { Button } from '@/components/ui/button';
import { loadMoreListings } from '@/src/app/[locale]/(public)/listings/actions';
import type { PropertyCardData, SearchFilters } from '@/lib/marketplace-types';

/** Pages that load on their own as the sentinel nears the viewport; after that the visitor asks. */
const AUTO_PAGES = 2;
/** Loaded pages are kept per query so Back from a listing lands where the visitor left. */
const CACHE_TTL_MS = 10 * 60 * 1000;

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

/**
 * Continuation for the results page. The first page is SSR'd by the server component; this appends
 * further cursors. The first {@link AUTO_PAGES} load automatically when a sentinel nears the
 * viewport; after that an explicit "Load more · 48 of 132" button takes over, so the footer stays
 * reachable. The parent keys it on the active filters, so a new query starts from a clean slate.
 */
export function LoadMoreListings({
  filters,
  initialCursor,
  initialCount,
  total,
}: {
  filters: SearchFilters;
  initialCursor: string | null;
  /** How many results the server already rendered. */
  initialCount: number;
  total: number;
}) {
  const t = useTranslations('common');
  const tList = useTranslations('listings');
  const tErrors = useTranslations('errors');
  const [items, setItems] = useState<PropertyCardData[]>([]);
  const [cursor, setCursor] = useState<string | null>(initialCursor);
  const [pages, setPages] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const scrollY = useRef(0);
  const cacheKey = `Gezalink_results:${JSON.stringify(filters)}`;

  // Back from a listing remounts this component with no loaded pages; put them (and the scroll
  // position) back from this tab's session storage.
  useEffect(() => {
    const cached = readCache(cacheKey);
    if (!cached) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- session storage only exists after mount; the server render has no pages to restore
    setItems(cached.items);
    setCursor(cached.cursor);
    setPages(cached.pages);
    requestAnimationFrame(() => window.scrollTo({ top: cached.scrollY }));
  }, [cacheKey]);

  useEffect(() => {
    const onScroll = () => {
      scrollY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Persist after each page, and the scroll position as the page is left.
  useEffect(() => {
    if (items.length === 0) return;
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

  const loadMore = useCallback(async () => {
    if (loading || !cursor) return;
    setLoading(true);
    setError(false);
    try {
      const res = await loadMoreListings(filters, cursor);
      setItems((prev) => [...prev, ...res.items]);
      setCursor(res.nextCursor);
      setPages((p) => p + 1);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [cursor, filters, loading]);

  const auto = pages < AUTO_PAGES;
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !cursor || error || !auto) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMore();
      },
      { rootMargin: '600px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, error, auto, loadMore]);

  const loaded = Math.min(initialCount + items.length, total);

  return (
    <>
      {items.length > 0 && (
        <div className="mt-5">
          <PropertyGrid items={items} priorityCount={0} headingLevel="h2" />
        </div>
      )}

      {loading && (
        <div className="mt-5" aria-busy="true">
          <PropertyGridSkeleton count={4} />
        </div>
      )}

      {error && (
        <div role="alert" className="mt-8 flex flex-col items-center gap-3 text-center">
          <p className="text-sm text-muted-foreground">{t('loadMoreError')}</p>
          <Button type="button" onClick={loadMore} variant="outline" size="md" shape="pill">
            <RotateCw /> {tErrors('retry')}
          </Button>
        </div>
      )}

      {cursor && !loading && !error && (
        <div ref={sentinel} className="mt-10 flex flex-col items-center gap-2">
          <Button type="button" onClick={loadMore} variant="outline" size="md" shape="pill">
            {t('loadMore')} · {tList('loadedOf', { loaded, total })}
          </Button>
        </div>
      )}

      {/* Only the count changes between loads, so announce that, not the whole grid. */}
      <p className="sr-only" role="status" aria-live="polite">
        {items.length > 0 ? tList('loadedOf', { loaded, total }) : ''}
      </p>
    </>
  );
}
