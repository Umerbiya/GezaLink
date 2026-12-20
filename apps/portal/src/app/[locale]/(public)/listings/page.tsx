import type { Metadata } from 'next';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { SearchX } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { searchListings, getPublicSubCities } from '@Gezalink/api/public/search';
import { FEED_PAGE_SIZE } from '@Gezalink/core-sdk/search';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { localeAlternates, pageTitle } from '@/lib/seo';
import type { SearchFilters } from '@/lib/marketplace-types';
import { ListingsToolbar } from '@/components/marketplace/listings-toolbar';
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
  const [{ items, premium, nextCursor, total }, subCities] = await Promise.all([
    searchListings(filters, undefined, FEED_PAGE_SIZE.web),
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


      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <ResultsSummary total={total} sort={filters.sort} />
      </div>

      <section className="mt-4" aria-label={t('resultsRegion')}>
        {total === 0 ? (
          <EmptyState
            icon={SearchX}
            tone="muted"
            title={t('noResults')}
            body={t('noResultsBody')}
            action={
              <Link href="/listings" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
                {t('clearFilters')}
              </Link>
            }
          />
        ) : (
          <>
            {/* R2: a Premium placement is marked as one. The strip is the first page only, filter-matched, and its listings are
                left out of the list below, so nothing appears twice. */}
            {premium.length > 0 && (
              <section aria-labelledby="premium-strip-title" className="mb-8 rounded-2xl bg-muted/50 p-4 sm:p-5" data-testid="premium-strip">
                <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h2 id="premium-strip-title" className="text-base font-semibold">{t('premiumStripTitle')}</h2>
                  <p className="text-sm text-muted-foreground">{t('premiumStripNote')}</p>
                </div>
                <PropertyGrid items={premium} headingLevel="h3" priorityCount={premium.length} />
              </section>
            )}
            <PropertyGrid items={items} headingLevel="h2" priorityCount={premium.length > 0 ? 0 : 4} />
            {/* Keyed on the filters: a new query remounts it, dropping pages
                appended for the previous one (audit A3). */}
            <LoadMoreListings
              key={filterKey}
              filters={filters}
              initialCursor={nextCursor}
              initialIds={[...premium, ...items].map((l) => l.id)}
              initialCount={premium.length + items.length}
              total={total}
            />
          </>
        )}
      </section>
    </PageContainer>
  );
}
