'use client';

import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { useRecentlyViewedStore } from '@/stores/recently-viewed';
import { hydrateListingCards } from '@/src/app/[locale]/(public)/actions';
import { PropertyCard } from '@/components/marketplace/property-card';
import { PageContainer } from '@/components/marketplace/page-shell';

/**
 * Horizontal rail of the guest's recently-viewed listings. Client island —
 * renders nothing until hydrated / when empty, so it never disturbs SSR.
 * `excludeId` hides the listing currently being viewed (on the detail page).
 */
export function RecentlyViewedRail({
  title,
  excludeId,
}: {
  /** Overrides the default translated heading. */
  title?: string;
  excludeId?: string;
}) {
  const t = useTranslations('common');
  const hydrated = useRecentlyViewedStore((s) => s.hydrated);
  const ids = useRecentlyViewedStore((s) => s.ids).filter((id) => id !== excludeId);

  const { data } = useQuery({
    queryKey: ['recently-viewed-cards', ids],
    queryFn: () => hydrateListingCards(ids),
    enabled: hydrated && ids.length > 0,
  });

  if (!hydrated || !data || data.length === 0) return null;

  return (
    <section aria-labelledby="recently-viewed-title" className="py-12 lg:py-16">
      <PageContainer>
        <h2 id="recently-viewed-title" className="mb-6 text-xl font-bold heading-2 sm:text-2xl">
          {title ?? t('recentlyViewed')}
        </h2>
        <div className="grid grid-cols-1 gap-5 min-[420px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
          {data.slice(0, 5).map((item) => (
            <PropertyCard key={item.id} data={item} priority={false} density="compact" sizes="rail" />
          ))}
        </div>
      </PageContainer>
    </section>
  );
}
