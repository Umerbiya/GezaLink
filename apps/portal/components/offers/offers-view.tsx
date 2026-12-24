'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Tag } from 'lucide-react';
import type { OfferView } from '@Gezalink/api/modules/engagement';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { OfferCard } from './offer-card';

export type OffersBox = 'made' | 'received';
export type OffersFilter = 'all' | 'open' | 'accepted' | 'closed';

const FILTERS: readonly OffersFilter[] = ['all', 'open', 'accepted', 'closed'];

/**
 * "My offers" (`made`: the seeker's, newest move first) and "Offers received" (`received`: the lister's, grouped by listing so the offers
 * that compete for one listing sit together). The filter is a link (`?status=`), so the server renders each tab and a back button works.
 */
export function OffersView({ box, filter, offers }: { box: OffersBox; filter: OffersFilter; offers: OfferView[] }) {
  const t = useTranslations('offers');
  const base = box === 'made' ? '/offers' : '/offers/received';

  const groups = useMemo(() => {
    if (box === 'made') return null;
    const byListing = new Map<string, { listing: OfferView['listing']; items: OfferView[] }>();
    for (const o of offers) {
      const g = byListing.get(o.listing.id) ?? { listing: o.listing, items: [] };
      g.items.push(o);
      byListing.set(o.listing.id, g);
    }
    return [...byListing.values()];
  }, [box, offers]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t(`${box}.title`)}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t(`${box}.subtitle`)}</p>
      </header>

      <nav aria-label={t('tabs.label')} className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={f === 'all' ? base : `${base}?status=${f}`}
            aria-current={f === filter ? 'page' : undefined}
            className={cn(buttonVariants({ variant: f === filter ? 'secondary' : 'ghost', size: 'md' }), 'font-medium')}
          >
            {t(`tabs.${f}`)}
          </Link>
        ))}
      </nav>

      {offers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-10 text-center">
          <Tag className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
          <p className="mt-3 text-sm font-medium">{t(`${box}.empty.title`)}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t(`${box}.empty.body`)}</p>
          {box === 'made' ? (
            <Link href="/listings" className={cn(buttonVariants({ size: 'md' }), 'mt-4')}>{t('made.empty.cta')}</Link>
          ) : null}
        </div>
      ) : groups ? (
        <div className="space-y-8">
          {groups.map((g) => (
            <section key={g.listing.id} aria-labelledby={`g-${g.listing.id}`} className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id={`g-${g.listing.id}`} className="text-base font-semibold">{g.listing.title}</h2>
                <ListingRefText value={g.listing.reference_number} />
                <p className="text-sm text-muted-foreground">
                  {t('group.count', { count: g.items.length })} ·{' '}
                  <Link href={`/listings/${g.listing.id}`} className="underline-offset-2 hover:underline">{t('group.viewListing')}</Link>
                </p>
              </div>
              <ul className="space-y-3">
                {g.items.map((o) => (
                  <li key={o.id}><OfferCard offer={o} /></li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className="space-y-3">
          {offers.map((o) => (
            <li key={o.id}><OfferCard offer={o} /></li>
          ))}
        </ul>
      )}
    </div>
  );
}
