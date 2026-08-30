'use client';

import { useTranslations } from 'next-intl';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { loadMoreListings } from '@/src/app/[locale]/(public)/listings/actions';
import type { PropertyCardData, SearchFilters } from '@/lib/marketplace-types';

/**
 * Infinite-scroll continuation for the results page. The first page is SSR'd by
 * the server component above; this appends further cursors, auto-loading when a
 * sentinel scrolls into view (with a manual fallback button).
 */
export function LoadMoreListings({
  filters,
  initialCursor,
}: {
  filters: SearchFilters;
  initialCursor: string | null;
}) {
  const t = useTranslations('common');
  const [items, setItems] = useState<PropertyCardData[]>([]);
  const [cursor, setCursor] = useState<string | null>(initialCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const sentinel = useRef<HTMLDivElement | null>(null);

  const loadMore = useCallback(async () => {
    if (loading || !cursor) return;
    setLoading(true);
    setError(false);
    try {
      const res = await loadMoreListings(filters, cursor);
      setItems((prev) => [...prev, ...res.items]);
      setCursor(res.nextCursor);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [cursor, filters, loading]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !cursor) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMore();
      },
      { rootMargin: '600px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, loadMore]);

  return (
    <>
      {items.length > 0 && (
        <div className="mt-5">
          <PropertyGrid items={items} priorityCount={0} />
        </div>
      )}

      {loading && (
        <div className="mt-5">
          <PropertyGridSkeleton count={4} />
        </div>
      )}

      {error && (
        <div className="mt-6 text-center">
          <p className="text-sm text-muted-foreground">{t('loadMoreError')}</p>
          <button onClick={loadMore} className="mt-2 text-sm font-medium text-primary hover:underline">
            Retry
          </button>
        </div>
      )}

      {/* Sentinel + manual fallback */}
      {cursor && !loading && (
        <div ref={sentinel} className="mt-6 flex justify-center">
          <button
            onClick={loadMore}
            className="rounded-full border border-border px-6 py-2.5 text-sm font-medium hover:bg-muted"
          >
            {t('loadMore')}
          </button>
        </div>
      )}
    </>
  );
}
