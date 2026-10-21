'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RotateCw } from 'lucide-react';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { ctaVariants } from '@/components/marketplace/cta';
import { loadMoreListings } from '@/src/app/[locale]/(public)/listings/actions';
import type { PropertyCardData, SearchFilters } from '@/lib/marketplace-types';

/**
 * Infinite-scroll continuation for the results page. The first page is SSR'd by
 * the server component above; this appends further cursors, auto-loading when a
 * sentinel scrolls into view (with a manual fallback button). The parent keys it
 * on the active filters, so a new query starts from a clean slate.
 */
export function LoadMoreListings({
  filters,
  initialCursor,
}: {
  filters: SearchFilters;
  initialCursor: string | null;
}) {
  const t = useTranslations('common');
  const tErrors = useTranslations('errors');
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
    if (!node || !cursor || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMore();
      },
      { rootMargin: '600px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, error, loadMore]);

  return (
    <>
      {items.length > 0 && (
        <div className="mt-5">
          <PropertyGrid items={items} priorityCount={0} />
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
          <button type="button" onClick={loadMore} className={ctaVariants({ variant: 'outline', size: 'sm' })}>
            <RotateCw /> {tErrors('retry')}
          </button>
        </div>
      )}

      {/* Sentinel + manual fallback */}
      {cursor && !loading && !error && (
        <div ref={sentinel} className="mt-10 flex justify-center">
          <button type="button" onClick={loadMore} className={ctaVariants({ variant: 'outline' })}>
            {t('loadMore')}
          </button>
        </div>
      )}
    </>
  );
}
