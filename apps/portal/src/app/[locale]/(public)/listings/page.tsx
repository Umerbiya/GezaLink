import type { Metadata } from 'next';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { SearchX } from 'lucide-react';
import { searchListings, getActiveDiscountCount } from '@Gezalink/api/public/search';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { localeAlternates, pageTitle } from '@/lib/seo';
import type { SearchFilters } from '@/lib/marketplace-types';
import { SearchBar } from '@/components/marketplace/search-bar';
import { FilterSheet } from '@/components/marketplace/filter-sheet';
import { SortMenu } from '@/components/marketplace/sort-menu';
import { SaveSearchButton } from '@/components/marketplace/save-search-button';
import { FindMeSearchButton } from '@/components/marketplace/find-me-dialog';
import { FilterChips } from '@/components/marketplace/filter-chips';
import { TypeChips } from '@/components/marketplace/type-chips';
import { DiscountsBanner } from '@/components/marketplace/discounts-banner';
import { NextViewingBanner } from '@/components/marketplace/next-viewing-banner';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { LoadMoreListings } from '@/components/marketplace/load-more-listings';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { ctaVariants } from '@/components/marketplace/cta';
import { Link } from '@/i18n/navigation';

type ListingsT = Awaited<ReturnType<typeof getTranslations<'listings'>>>;

/** The page heading tracks the purpose filter and free-text query. */
function headingFor(filters: SearchFilters, t: ListingsT): string {
  if (filters.q) return t('headingQuery', { q: filters.q });
  if (filters.purpose === 'sale') return t('headingSale');
  if (filters.purpose === 'rent') return t('headingRent');
  return t('headingAll');
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'listings' });
  const filters = parseSearchFilters(await searchParams);
  const title = pageTitle(headingFor(filters, t));

  // Only the purpose facet gets its own canonical; every other filter
  // combination canonicalises to it so crawlers don't index the long tail.
  const canonicalPath = filters.purpose ? `/listings?purpose=${filters.purpose}` : '/listings';
  return {
    title,
    description: t('metaDescription'),
    alternates: localeAlternates(locale, canonicalPath),
    openGraph: { title, description: t('metaDescription'), type: 'website' },
  };
}

export default async function ListingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('listings');

  const filters = parseSearchFilters(await searchParams);
  const [{ items, nextCursor, total }, discountCount] = await Promise.all([
    searchListings(filters, undefined),
    getActiveDiscountCount(),
  ]);
  const filterKey = JSON.stringify(filtersToQuery(filters));

  return (
    <PageContainer className="py-8 lg:py-10">
      <header>
        <h1 className="text-2xl font-bold tracking-[-0.02em] sm:text-3xl">{headingFor(filters, t)}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground" aria-live="polite">
          {t('resultCount', { count: total })}
        </p>
      </header>

      {/* Toolbar */}
      <div className="mt-6 space-y-4 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
        <SearchBar />
        <TypeChips />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <FilterSheet />
          <div className="flex flex-wrap items-center gap-2">
            <SaveSearchButton />
            <FindMeSearchButton />
            <SortMenu />
          </div>
        </div>
        <FilterChips />
      </div>

      {/* Explore banners — imminent viewing (client island, guest-safe) + live deals */}
      <div className="mt-5 grid gap-3 empty:hidden sm:grid-cols-2">
        <NextViewingBanner />
        <DiscountsBanner count={discountCount} />
      </div>

      <section className="mt-8" aria-label={t('resultsRegion')}>
        {total === 0 ? (
          <EmptyState
            icon={SearchX}
            tone="muted"
            title={t('noResults')}
            body={t('noResultsBody')}
            action={
              <>
                {/* The one moment the customer has just proved they can't find it
                    themselves: offer the advisor-led search. */}
                <FindMeSearchButton />
                <Link href="/listings" className={ctaVariants({ variant: 'outline', size: 'sm' })}>
                  {t('clearFilters')}
                </Link>
              </>
            }
          />
        ) : (
          <>
            <PropertyGrid items={items} />
            {/* Keyed on the filters: a new query remounts it, dropping pages
                appended for the previous one (audit A3). */}
            <LoadMoreListings key={filterKey} filters={filters} initialCursor={nextCursor} />
          </>
        )}
      </section>
    </PageContainer>
  );
}
