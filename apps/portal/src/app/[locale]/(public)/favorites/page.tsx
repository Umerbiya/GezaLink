'use client';

import { useQuery } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useFavoritesStore } from '@/stores/favorites';
import { hydrateListingCards } from '../actions';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { ClearGuestData } from '@/components/marketplace/clear-guest-data';
import { Link } from '@/i18n/navigation';

export default function FavoritesPage() {
  const t = useTranslations('account');
  const hydrated = useFavoritesStore((s) => s.hydrated);
  const ids = useFavoritesStore((s) => s.ids);

  const { data, isLoading } = useQuery({
    queryKey: ['favorite-cards', ids],
    queryFn: () => hydrateListingCards(ids),
    enabled: hydrated && ids.length > 0,
  });

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-bold tracking-tight">{t('savedHomesTitle')}</h1>

      <div className="mt-6">
        {!hydrated || (ids.length > 0 && isLoading) ? (
          <PropertyGridSkeleton count={4} />
        ) : ids.length === 0 ? (
          <div className="grid place-items-center rounded-xl border border-dashed border-border py-20 text-center">
            <Heart className="size-10 text-muted-foreground" />
            <p className="mt-4 text-lg font-medium">{t('noSavedTitle')}</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {t('noSavedBody')}
            </p>
            <Link href="/listings" className="mt-4 text-sm font-medium text-primary hover:underline">
              {t('browseListings')}
            </Link>
          </div>
        ) : (
          <PropertyGrid items={data ?? []} priorityCount={0} />
        )}
      </div>

      <div className="mt-12 border-t border-border pt-6">
        <ClearGuestData />
      </div>
    </div>
  );
}
