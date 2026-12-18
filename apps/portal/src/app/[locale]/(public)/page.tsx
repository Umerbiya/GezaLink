import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import * as Sentry from '@sentry/nextjs';
import { ShieldCheck, ArrowRight, Search, KeyRound, Home as HomeIcon } from 'lucide-react';
import {
  getFeaturedListings,
  getHomeFacets,
  getLatestListings,
  getRecentlyReducedListings,
} from '@Gezalink/api/public/search';
import { getLandingIndex } from '@Gezalink/api/public/landing';
import Image from 'next/image';
import { Link } from '@/i18n/navigation';
import { HeroSearch, type HeroSearchHints } from '@/components/marketplace/hero-search';
import { BrowseByType } from '@/components/marketplace/browse-by-type';
import { PopularAreas } from '@/components/marketplace/popular-areas';
import { PopularSearches } from '@/components/marketplace/popular-searches';
import { ListPropertyBand } from '@/components/marketplace/list-property-band';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { PropertyCard } from '@/components/marketplace/property-card';
import { HomeRail } from '@/components/marketplace/home-rail';
import { BadgesExplainer } from '@/components/marketplace/badges-explainer';
import { RecentlyViewedRail } from '@/components/marketplace/recently-viewed-rail';
import { Reveal } from '@/components/marketplace/reveal';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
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
  const [shelf, facets, reduced, landing] = await Promise.all([
    getFeaturedListings(8)
      .then(async (items) =>
        items.length > 0 ? { kind: 'featured' as const, items } : { kind: 'latest' as const, items: await getLatestListings(8) },
      )
      .catch((error: unknown) => {
        Sentry.captureException(error);
        return { kind: 'latest' as const, items: [] };
      }),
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

  return (
    <>
      {/* ── Hero: a full-width photo, centred title + search over it, and the popular homes rail
          running down off its lower edge (the cards straddle the photo and the page). ───────── */}
      <section aria-labelledby="home-hero-title" className="relative isolate">
        <div
          className={cn('absolute inset-x-0 top-0 -z-10 overflow-hidden bg-brand-dark', featured.length > 0 ? 'bottom-36' : 'bottom-0')}
          aria-hidden
        >
          <Image
            src="/hero/home-hero.jpg"
            alt=""
            fill
            priority
            sizes="100vw"
            className="object-cover object-[50%_40%]"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/45 to-black/65" />
          <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-background/90 to-transparent" />
        </div>

        <PageContainer className={cn('pt-12 sm:pt-16 lg:pt-20', featured.length === 0 && 'pb-20 sm:pb-28 lg:pb-32')}>
          <div className="mx-auto max-w-3xl text-center">
            <h1
              id="home-hero-title"
              className="text-4xl font-bold text-white heading-display [text-shadow:0_2px_24px_rgb(0_0_0/0.45)] sm:text-5xl lg:text-6xl"
            >
              {t('heroTitle')}
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-white/90 [text-shadow:0_1px_12px_rgb(0_0_0/0.5)] sm:text-lg">
              {t('heroSubtitle')}
            </p>
            <div className="mx-auto mt-8 flex max-w-2xl flex-col items-center">
              <HeroSearch placeholder={t('searchPlaceholder')} hints={t.raw('searchHints') as HeroSearchHints} />
            </div>
          </div>

          {featured.length > 0 && (
            <div className="mt-12 sm:mt-14 lg:mt-16">
              <div className="mb-5 flex items-end justify-between gap-4 text-white sm:mb-6">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold [text-shadow:0_1px_12px_rgb(0_0_0/0.5)] sm:text-2xl">
                    {t(shelf.kind === 'featured' ? 'featuredHomes' : 'latestHomes')}
                  </h2>
                  <p className="mt-1 text-sm text-white/90 [text-shadow:0_1px_10px_rgb(0_0_0/0.5)]">
                    {t(shelf.kind === 'featured' ? 'featuredHomesSubtitle' : 'latestHomesSubtitle')}
                  </p>
                </div>
                <Link
                  href="/listings"
                  className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium underline underline-offset-4 [text-shadow:0_1px_10px_rgb(0_0_0/0.5)] hover:text-white/80"
                >
                  {t('seeAllHomes')} <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                </Link>
              </div>
              <HomeRail previousLabel={t('railPrevious')} nextLabel={t('railNext')}>
                {featured.map((item, i) => (
                  <li key={item.id} className="w-[280px] shrink-0 snap-start sm:w-[272px]">
                    <PropertyCard data={item} priority={i < 4} sizes="rail" className="h-full" />
                  </li>
                ))}
              </HomeRail>
            </div>
          )}
        </PageContainer>
      </section>

      {featured.length === 0 && (
        <section aria-labelledby="home-featured-title" className="py-16 lg:py-24">
          <PageContainer>
            <h2 id="home-featured-title" className="sr-only">{t('latestHomes')}</h2>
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
          </PageContainer>
        </section>
      )}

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
