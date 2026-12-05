import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as Sentry from '@sentry/nextjs';
import { ShieldCheck, ArrowRight, Search, KeyRound, Home as HomeIcon } from 'lucide-react';
import {
  getFeaturedListings,
  getHomeFacets,
  getLatestListings,
  getMarketplaceStats,
  getRecentlyReducedListings,
} from '@Gezalink/api/public/search';
import { getLandingIndex } from '@Gezalink/api/public/landing';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { Link } from '@/i18n/navigation';
import { HeroSearch } from '@/components/marketplace/hero-search';
import { BrowseByType } from '@/components/marketplace/browse-by-type';
import { PopularAreas } from '@/components/marketplace/popular-areas';
import { PopularSearches } from '@/components/marketplace/popular-searches';
import { ListPropertyBand } from '@/components/marketplace/list-property-band';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { BadgesExplainer } from '@/components/marketplace/badges-explainer';
import { RecentlyViewedRail } from '@/components/marketplace/recently-viewed-rail';
import { HeroShowcase, type HeroShowcaseImage } from '@/components/marketplace/hero-showcase';
import { Reveal } from '@/components/marketplace/reveal';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { cn, formatEtbCompact, priceUnitForPurpose } from '@/lib/utils';
import { localeAlternates } from '@/lib/seo';

// Statically generated and refreshed every minute: the featured grid and stats are public and
// identical for every visitor, so there is no reason to read two tables on every request.
export const revalidate = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'home' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    alternates: localeAlternates(locale, ''),
    openGraph: { title: t('metaTitle'), description: t('metaDescription'), type: 'website' },
  };
}

const STEP_ICONS = [Search, ShieldCheck, KeyRound] as const;
const STEP_KEYS = [
  { title: 'stepSearchTitle', body: 'stepSearchBody' },
  { title: 'stepVerifyTitle', body: 'stepVerifyBody' },
  { title: 'stepMoveTitle', body: 'stepMoveBody' },
] as const;

export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('home');

  // A failed featured read degrades to the empty state; it must not take the
  // whole landing page down with it (stats already return null on error).
  // S4.5: the shelf is the live Featured listings (a boost the owner bought, rotated by hour). While none is running it is the newest
  // listings under their own heading, so the label is always true and the page is not an empty box before the first boost is sold.
  const [shelf, stats, facets, reduced, landing] = await Promise.all([
    getFeaturedListings(8)
      .then(async (items) =>
        items.length > 0 ? { kind: 'featured' as const, items } : { kind: 'latest' as const, items: await getLatestListings(8) },
      )
      .catch((error: unknown) => {
        Sentry.captureException(error);
        return { kind: 'latest' as const, items: [] };
      }),
    getMarketplaceStats(),
    getHomeFacets(),
    // "Recently reduced" is a bonus shelf: a failed read leaves it out rather than taking the page down.
    getRecentlyReducedListings(4).catch((error: unknown) => {
      Sentry.captureException(error);
      return [];
    }),
    // Links to the busiest landing pages (S6.6); the same: a failed read leaves the section out.
    getLandingIndex()
      .then((index) => [...index].sort((a, b) => b.count - a.count).slice(0, 8))
      .catch((error: unknown) => {
        Sentry.captureException(error);
        return [];
      }),
  ]);

  const featured = shelf.items;

  // The first featured listing with a photo is the hero visual (and a live preview of the inventory).
  const heroImage = featured
    .map((item): HeroShowcaseImage | null => {
      const src = resolveMediaUrl(item.primary_image_url);
      if (!src) return null;
      const location = item.city_name ? `${item.sub_city.name}, ${item.city_name}` : item.sub_city.name;
      return {
        src,
        alt: item.title,
        price: formatEtbCompact(item.price, priceUnitForPurpose(item.purpose)),
        location,
      };
    })
    .find((x): x is HeroShowcaseImage => x !== null);

  // Only real, non-zero aggregates are shown (audit A1): no placeholder figures.
  const nf = new Intl.NumberFormat(locale === 'am' ? 'am-ET' : 'en-US');
  const statItems = stats
    ? [
        { value: stats.activeListings, label: t('statsActiveListings') },
        { value: stats.verifiedListings, label: t('statsVerifiedListings') },
        { value: stats.subCities, label: t('statsSubcities') },
      ].filter((s) => s.value > 0)
    : [];

  return (
    <>
      {/* ── Hero: copy + search on the left, live listing parallax right ─── */}
      <section
        aria-labelledby="home-hero-title"
        className="relative overflow-hidden border-b border-border bg-gradient-to-b from-brand-light/50 via-background to-background"
      >
        <PageContainer className="grid items-center gap-12 py-14 sm:py-16 lg:min-h-[560px] lg:grid-cols-2 lg:py-20">
          <div className="max-w-xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/20 bg-card/70 px-3 py-1.5 text-xs font-semibold text-brand-text shadow-sm">
              <ShieldCheck className="size-3.5" aria-hidden />
              {t('trustedBadge')}
            </span>
            <h1
              id="home-hero-title"
              className="mt-6 text-4xl font-bold heading-display text-foreground sm:text-5xl lg:text-6xl"
            >
              {t('heroTitle')}
            </h1>
            <p className="mt-5 max-w-prose text-lg leading-relaxed text-muted-foreground">{t('heroSubtitle')}</p>
            <div className="mt-8">
              <HeroSearch placeholder={t('searchPlaceholder')} />
            </div>
            <div className="mt-5 text-sm">
              <Link href="/listings" className={cn(buttonVariants({ variant: 'brand-link', shape: 'pill' }), 'h-auto px-0 py-0')}>
                {t('browseInventory')} <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>

            {statItems.length > 0 && (
              <dl className="mt-10 grid grid-cols-1 gap-6 border-t border-border pt-6 min-[420px]:grid-cols-3">
                {statItems.map((s) => (
                  <div key={s.label} className="flex flex-col-reverse">
                    <dt className="mt-1 text-xs leading-snug text-muted-foreground">{s.label}</dt>
                    <dd className="text-2xl font-bold tabular-nums tracking-tight text-foreground sm:text-3xl">
                      {nf.format(s.value)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          <div className="relative h-[300px] sm:h-[380px] lg:h-[460px]">
            <HeroShowcase image={heroImage} />
          </div>
        </PageContainer>
      </section>

      {/* ── Featured ──────────────────────────────────────────────────────── */}
      <section aria-labelledby="home-featured-title" className="py-16 lg:py-24">
        <PageContainer>
            <div className="mb-8 flex items-end justify-between gap-4">
              <div>
                <h2 id="home-featured-title" className="text-2xl font-bold heading-1 sm:text-3xl">
                  {t(shelf.kind === 'featured' ? 'featuredHomes' : 'latestHomes')}
                </h2>
                <p className="mt-2 max-w-lg text-muted-foreground">{t(shelf.kind === 'featured' ? 'featuredHomesSubtitle' : 'latestHomesSubtitle')}</p>
              </div>
              {featured.length > 0 && (
                <Link
                  href="/listings"
                  className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill', className: 'hidden sm:inline-flex' })}
                >
                  {t('viewAll')} <ArrowRight aria-hidden />
                </Link>
              )}
            </div>
            {featured.length > 0 ? (
              <PropertyGrid items={featured} />
            ) : (
              <EmptyState
                icon={HomeIcon}
                title={t('featuredEmptyTitle')}
                body={t('featuredEmptyBody')}
                action={
                  <Link href="/listings" className={buttonVariants({ size: 'md', shape: 'pill' })}>
                    {t('browseInventory')}
                  </Link>
                }
              />
            )}
            {featured.length > 0 && (
              <div className="mt-8 text-center sm:hidden">
                <Link href="/listings" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
                  {t('viewAll')} <ArrowRight aria-hidden />
                </Link>
              </div>
            )}
        </PageContainer>
      </section>

      {reduced.length > 0 && (
        <section aria-labelledby="home-reduced-title" className="border-t border-border pb-16 pt-12 lg:pb-24 lg:pt-16">
          <PageContainer>
            <div className="mb-8 flex items-end justify-between gap-4">
              <div>
                <h2 id="home-reduced-title" className="text-2xl font-bold heading-1 sm:text-3xl">{t('reducedTitle')}</h2>
                <p className="mt-2 max-w-lg text-muted-foreground">{t('reducedSubtitle')}</p>
              </div>
            </div>
            <PropertyGrid items={reduced} priorityCount={0} />
          </PageContainer>
        </section>
      )}

      <BrowseByType
        counts={facets ? Object.fromEntries(facets.types.map((x) => [x.type, x.count])) : null}
      />

      <PopularAreas areas={facets?.areas ?? []} />

      <PopularSearches searches={landing} />

      {/* ── How it works ──────────────────────────────────────────────────── */}
      <section aria-labelledby="home-how-title" className="border-y border-border bg-muted/40 py-16 lg:py-24">
        <PageContainer>
          <Reveal>
            <div className="max-w-2xl">
              <h2 id="home-how-title" className="text-2xl font-bold heading-1 sm:text-3xl">
                {t('howItWorks')}
              </h2>
              <p className="mt-2 text-muted-foreground">{t('howItWorksSubtitle')}</p>
            </div>
            <ol className="mt-12 grid gap-6 sm:grid-cols-3">
              {STEP_KEYS.map((step, i) => {
                const Icon = STEP_ICONS[i];
                return (
                  <li key={step.title} className="rounded-2xl border border-border bg-card p-6 shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="grid size-11 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
                        <Icon className="size-5" />
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-gold-text" aria-hidden>
                        0{i + 1}
                      </span>
                    </div>
                    <h3 className="mt-5 text-lg font-semibold">{t(step.title)}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t(step.body)}</p>
                  </li>
                );
              })}
            </ol>
          </Reveal>
        </PageContainer>
      </section>

      {/* ── What the badges mean (D17) ─────────────────────────────────────── */}
      <section aria-labelledby="home-badges-title" className="py-16 lg:py-24">
        <PageContainer>
          <div className="max-w-2xl">
            <h2 id="home-badges-title" className="text-2xl font-bold heading-1 sm:text-3xl">{t('badgesTitle')}</h2>
            <p className="mt-2 text-muted-foreground">{t('badgesSubtitle')}</p>
          </div>
          <BadgesExplainer className="mt-10" />
          <p className="mt-6 text-sm">
            <Link href="/help/badges" className={cn(buttonVariants({ variant: 'brand-link', shape: 'pill' }), 'h-auto px-0 py-0')}>
              {t('badgesLearnMore')} <ArrowRight className="size-4" aria-hidden />
            </Link>
          </p>
        </PageContainer>
      </section>

      <ListPropertyBand />

      <RecentlyViewedRail />
    </>
  );
}
