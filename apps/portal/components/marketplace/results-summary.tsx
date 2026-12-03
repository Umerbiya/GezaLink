import { getTranslations } from 'next-intl/server';
import type { SearchSort } from '@/lib/marketplace-types';

const SORT_KEY: Record<SearchSort, string> = {
  newest: 'newest',
  price_asc: 'priceAsc',
  price_desc: 'priceDesc',
  relevance: 'relevance',
};

/**
 * "132 homes · Sorted by Newest". Live region, so a filter change announces its new count.
 * Pagination progress ("24 of 132") is owned by `LoadMoreListings`, which knows what has loaded.
 */
export async function ResultsSummary({ total, sort = 'relevance' }: { total: number; sort?: SearchSort }) {
  const t = await getTranslations('listings');
  return (
    <p className="text-sm text-muted-foreground" aria-live="polite">
      <span className="font-medium text-foreground">{t('homesCount', { count: total })}</span>
      <span aria-hidden> · </span>
      {t('sortedBy', { sort: t(SORT_KEY[sort]) })}
    </p>
  );
}
