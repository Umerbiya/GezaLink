'use client';

import { useQuery } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useFavoritesStore } from '@/stores/favorites';
import { hydrateListingCards } from '@/src/app/[locale]/(public)/actions';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { EmptyState } from '@/components/marketplace/page-shell';
import { ctaVariants } from '@/components/marketplace/cta';
import { Link } from '@/i18n/navigation';

/**
 * Saved homes. Guest-first: IDs live in the local favorites store (synced to
 * the account after sign-in), and cards are hydrated from the server.
 */
export function FavoritesView() {
  const t = useTranslations('account');
  const hydrated = useFavoritesStore((s) => s.hydrated);
  const ids = useFavoritesStore((s) => s.ids);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['favorite-cards', ids],
    queryFn: () => hydrateListingCards(ids),
    enabled: hydrated && ids.length > 0,
  });

  if (!hydrated || (ids.length > 0 && isLoading)) return <PropertyGridSkeleton count={4} />;

  if (isError) {
    return (
      <div role="alert">
        <EmptyState
          icon={Heart}
          tone="danger"
          title={t('savedLoadError')}
          action={
            <button type="button" onClick={() => refetch()} className={ctaVariants({ variant: 'outline', size: 'sm' })}>
              {t('retry')}
            </button>
          }
        />
      </div>
    );
  }

  const cards = data ?? [];
  if (ids.length === 0 || cards.length === 0) {
    return (
      <EmptyState
        icon={Heart}
        title={t('noSavedTitle')}
        body={ids.length === 0 ? t('noSavedBody') : t('savedUnavailableBody')}
        action={
          <Link href="/listings" className={ctaVariants()}>
            {t('browseListings')}
          </Link>
        }
      />
    );
  }

  return <PropertyGrid items={cards} priorityCount={0} />;
}
