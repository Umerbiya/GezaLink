import type { Metadata } from 'next';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { SearchX } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { searchListings, getActiveDiscountCount, getPublicSubCities } from '@Gezalink/api/public/search';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { localeAlternates, pageTitle } from '@/lib/seo';
import type { SearchFilters } from '@/lib/marketplace-types';
import { FindMeSearchButton } from '@/components/marketplace/find-me-dialog';
import { ListingsToolbar } from '@/components/marketplace/listings-toolbar';
import { ExploreStrip } from '@/components/marketplace/explore-strip';
import { ResultsSummary } from '@/components/marketplace/results-summary';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { LoadMoreListings } from '@/components/marketplace/load-more-listings';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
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
  const [{ items, nextCursor, total }, discountCount, subCities] = await Promise.all([
    searchListings(filters, undefined),
    getActiveDiscountCount(),
    // The area filter degrades to "not offered" rather than failing the whole page.
    getPublicSubCities().catch((error: unknown) => {
      Sentry.captureException(error);
      return [];
    }),
  ]);
  const filterKey = JSON.stringify(filtersToQuery(filters));

  return (
    <PageContainer className="py-8 lg:py-10">
      <h1 className="text-2xl font-bold heading-1 sm:text-3xl">{headingFor(filters, t)}</h1>

      <ListingsToolbar subCities={subCities} className="mt-2" />

      <ExploreStrip discountCount={discountCount} />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <ResultsSummary total={total} sort={filters.sort} />
        {total > 0 && <FindMeSearchButton triggerStyle="link" />}
      </div>

      <section className="mt-4" aria-label={t('resultsRegion')}>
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
                <Link href="/listings" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
                  {t('clearFilters')}
                </Link>
              </>
            }
          />
        ) : (
          <>
            <PropertyGrid items={items} headingLevel="h2" />
            {/* Keyed on the filters: a new query remounts it, dropping pages
                appended for the previous one (audit A3). */}
            <LoadMoreListings
              key={filterKey}
              filters={filters}
              initialCursor={nextCursor}
              initialCount={items.length}
              total={total}
            />
          </>
        )}
      </section>
    </PageContainer>
  );
}
