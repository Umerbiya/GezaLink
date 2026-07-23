import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import { searchListings } from '@Gezalink/api/public/search';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { SearchBar } from '@/components/marketplace/search-bar';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { RecentlyViewedRail } from '@/components/marketplace/recently-viewed-rail';

/**
 * Marketplace home. SSR hero + a featured rail sourced from `searchListings`
 * (boosted/premium listings surface first in its ranking). Guest-accessible.
 * Rendered per-request for now (live featured rail); P4 switches to ISR.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return {
    alternates: {
      canonical: `/${locale}`,
      languages: Object.fromEntries(routing.locales.map((l) => [l, `/${l}`])),
    },
  };
}

export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('home');

  const { items } = await searchListings({ tier: 'premium' }, undefined);
  const featured = items.slice(0, 8);

  return (
    <>
      {/* Hero */}
      <section className="border-b border-border bg-gradient-to-b from-muted/40 to-background">
        <div className="mx-auto max-w-4xl px-4 py-16 text-center sm:px-6 sm:py-24 lg:px-8">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-muted-foreground">
            <ShieldCheck className="size-3.5 text-primary" />
            {t('trustedBadge')}
          </span>
          <h1 className="mt-5 text-4xl font-bold tracking-tight sm:text-5xl">{t('heroTitle')}</h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">{t('heroSubtitle')}</p>
          <div className="mx-auto mt-8 max-w-2xl">
            <SearchBar placeholder={t('searchPlaceholder')} />
          </div>
          <div className="mt-4 flex justify-center gap-3 text-sm">
            <Link href="/listings?purpose=sale" className="font-medium text-primary hover:underline">
              {t('browseInventory')}
            </Link>
          </div>
        </div>
      </section>

      {/* Featured rail */}
      {featured.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-end justify-between">
            <div>
              <h2 className="text-2xl font-bold tracking-tight">{t('featuredPremiumHomes')}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t('featuredSubtitle')}</p>
            </div>
            <Link
              href="/listings?tier=premium"
              className="flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              {t('viewAll')} <ArrowRight className="size-4" />
            </Link>
          </div>
          <PropertyGrid items={featured} />
        </section>
      )}

      <RecentlyViewedRail />

      {/* List-your-property CTA */}
      <section className="border-t border-border bg-muted/30">
        <div className="mx-auto max-w-4xl px-4 py-14 text-center sm:px-6 lg:px-8">
          <h2 className="text-2xl font-bold tracking-tight">{t('readyToList')}</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">{t('readyToListSubtitle')}</p>
          <Link
            href="/owner"
            className="mt-6 inline-block rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground hover:opacity-90"
          >
            {t('listForFree')}
          </Link>
        </div>
      </section>
    </>
  );
}
