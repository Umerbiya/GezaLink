'use client';

import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { useRecentlyViewedStore } from '@/stores/recently-viewed';
import { hydrateListingCards } from '@/src/app/[locale]/(public)/actions';
import { PropertyCard } from '@/components/marketplace/property-card';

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
    <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <h2 className="mb-5 text-xl font-bold tracking-tight">{title}</h2>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {data.slice(0, 5).map((item) => (
          <PropertyCard key={item.id} data={item} priority={false} />
        ))}
      </div>
    </section>
  );
}
