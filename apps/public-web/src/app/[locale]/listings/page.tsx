import 'server-only';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { searchListings, getPublicSubCities } from '@Gezalink/api/public/search';
import { parseSearchParams } from '@Gezalink/ui-web/web/search-params';
import { FilterSidebar, MobileFilterSheet } from '@/src/components/search/FilterPanel';
import { SearchResultsGrid } from '@/src/components/search/SearchResultsGrid';
import { SaveSearchButton } from '@/src/components/search/SaveSearchButton';

// ============================================================================
// RENDERING — force-dynamic: URL params drive all results, no ISR cache
// ============================================================================

export const dynamic = 'force-dynamic';

// ============================================================================
// SEO METADATA
// ============================================================================

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}): Promise<Metadata> {
  const sp = await searchParams;
  const flat = new URLSearchParams(
    Object.entries(sp).flatMap(([k, v]) =>
      Array.isArray(v) ? v.map((val) => [k, val]) : [[k, v]]
    )
  );
  const filters = parseSearchParams(flat);

  const purpose =
    filters.purpose === 'rent' ? 'Properties for Rent'
      : filters.purpose === 'sale' ? 'Properties for Sale'
        : 'All Listings';

  const title = filters.q
    ? `${purpose} — "${filters.q}" | Gezalink`
    : `${purpose} | Gezalink`;

  const description =
    'Browse verified properties for rent and sale across Addis Ababa. Filter by sub-city, price, bedrooms, amenities and more.';

  return {
    title,
    description,
    robots: { index: true, follow: true },
    openGraph: { title, description, type: 'website' },
  };
}

// ============================================================================
// RESULT SKELETON — shown while streaming
// ============================================================================

function ResultsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading results" className="flex flex-col gap-5">
      {/* top bar skeleton */}
      <div className="flex items-center justify-between gap-3">
        <div className="h-10 w-72 animate-pulse rounded-full bg-slate-200" />
        <div className="h-9 w-40 animate-pulse rounded-lg bg-slate-200" />
      </div>
      {/* grid skeleton */}
      <div className="grid grid-cols-2 gap-4 sm:gap-5 lg:grid-cols-3">
        {Array.from({ length: 9 }).map((_, i) => (
          <div
            key={i}
            className="animate-pulse overflow-hidden rounded-xl border border-slate-200 bg-white"
          >
            <div className="aspect-[16/10] bg-slate-200" />
            <div className="flex flex-col gap-2.5 p-3.5">
              <div className="h-4 w-3/4 rounded bg-slate-200" />
              <div className="h-5 w-1/2 rounded bg-slate-200" />
              <div className="h-3 w-full rounded bg-slate-100" />
              <div className="h-8 w-full rounded-lg bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// SERVER COMPONENT — fetches data then renders client grid + sidebar
// ============================================================================

async function ListingsContent({ sp }: { sp: URLSearchParams }) {
  const filters = parseSearchParams(sp);
  const cursor = sp.get('cursor') ?? undefined;
  const subCities = await getPublicSubCities();
  const result = await searchListings(filters, cursor);

  return (
    <>
      {/* Sidebar — desktop only; Client Component, needs Suspense */}
      <Suspense
        fallback={
          <aside className="hidden lg:block w-64 xl:w-72 flex-shrink-0">
            <div className="sticky top-[4.5rem] h-[600px] animate-pulse rounded-2xl border border-slate-200 bg-white" />
          </aside>
        }
      >
        <FilterSidebar subCities={subCities} />
      </Suspense>

      {/* Results — Client Component, needs Suspense */}
      <div className="min-w-0 flex-1">
        <Suspense fallback={<ResultsSkeleton />}>
          <SearchResultsGrid
            items={result.items}
            total={result.total}
            nextCursor={result.nextCursor}
            hadDemoted={result.hadDemoted}
          />
        </Suspense>
      </div>
    </>
  );
}

// ============================================================================
// PAGE
// ============================================================================

interface ListingsPageProps {
  searchParams: Promise<Record<string, string | string[]>>;
}

export default async function ListingsPage({ searchParams }: ListingsPageProps) {
  const raw = await searchParams;

  // Normalize to flat URLSearchParams (handles array values like property_type[])
  const sp = new URLSearchParams(
    Object.entries(raw).flatMap(([k, v]) =>
      Array.isArray(v) ? v.map((val) => [k, val]) : [[k, v]]
    )
  );

  const filters = parseSearchParams(sp);
  const subCitiesForSheet = await getPublicSubCities();

  const purposeLabel =
    filters.purpose === 'rent' ? 'Properties for Rent'
      : filters.purpose === 'sale' ? 'Properties for Sale'
        : 'All Listings';

  return (
    <div className="min-h-screen bg-slate-50">

      {/* ── PAGE HEADER ──────────────────────────────────────────────── */}
      <div className="border-b border-slate-200 bg-white px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-[1400px]">

          {/* Breadcrumb */}
          <nav
            className="mb-2 flex items-center gap-1.5 text-xs text-slate-500"
            aria-label="Breadcrumb"
          >
            <Link href="/" className="hover:text-indigo-600 transition-colors">
              Home
            </Link>
            <span aria-hidden>/</span>
            <span className="font-medium text-slate-800">Listings</span>
            {filters.purpose && (
              <>
                <span aria-hidden>/</span>
                <span className="capitalize font-medium text-slate-800">{filters.purpose}</span>
              </>
            )}
          </nav>

          <div className="flex items-end justify-between gap-4">
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
                {purposeLabel}
                {filters.q && (
                  <span className="ml-2 text-indigo-600">&quot;{filters.q}&quot;</span>
                )}
              </h1>
              <p className="mt-0.5 text-sm text-slate-500">
                Karta-verified properties across Addis Ababa
              </p>
            </div>

            {/* Mobile filter sheet trigger (Client Component → needs Suspense) */}
            <div className="lg:hidden flex-shrink-0">
              <Suspense fallback={
                <div className="h-10 w-24 animate-pulse rounded-full bg-slate-200" />
              }>
                <MobileFilterSheet subCities={subCitiesForSheet} />
              </Suspense>
            </div>

            {/* Desktop Save Search Action */}
            <div className="hidden lg:block flex-shrink-0">
              <SaveSearchButton filtersJson={JSON.stringify(filters)} rawParams={sp.toString()} />
            </div>
          </div>

          {/* Active filter chips summary */}
          {(filters.property_type?.length || filters.sub_city_id ||
            filters.min_price || filters.max_price || filters.bedrooms ||
            filters.has_parking || filters.has_elevator || filters.is_furnished ||
            filters.tier
          ) && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {filters.purpose && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 capitalize">
                    {filters.purpose}
                  </span>
                )}
                {filters.property_type?.map((pt: string) => (
                  <span key={pt} className="inline-flex rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 capitalize">
                    {pt}
                  </span>
                ))}
                {filters.sub_city_id && (
                  <span className="inline-flex rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700">
                    Sub-city filtered
                  </span>
                )}
                {(filters.min_price || filters.max_price) && (
                  <span className="inline-flex rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700">
                    {filters.min_price ? `ETB ${filters.min_price.toLocaleString()}` : 'Any'} –{' '}
                    {filters.max_price ? `ETB ${filters.max_price.toLocaleString()}` : 'Any'}
                  </span>
                )}
                {filters.bedrooms && (
                  <span className="inline-flex rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700">
                    {filters.bedrooms >= 4 ? '4+' : filters.bedrooms} bed{filters.bedrooms > 1 ? 's' : ''}
                  </span>
                )}
                {filters.is_furnished && (
                  <span className="inline-flex rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700">
                    Furnished
                  </span>
                )}
                {filters.tier === 'premium' && (
                  <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                    ⭐ Premium
                  </span>
                )}
              </div>
            )}
        </div>
      </div>

      {/* ── MAIN LAYOUT ──────────────────────────────────────────────── */}
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        <div className="flex gap-6">
          <Suspense
            fallback={
              <>
                <aside className="hidden lg:block w-64 xl:w-72 flex-shrink-0">
                  <div className="sticky top-[4.5rem] h-[600px] animate-pulse rounded-2xl border border-slate-200 bg-white" />
                </aside>
                <div className="min-w-0 flex-1">
                  <ResultsSkeleton />
                </div>
              </>
            }
          >
            <ListingsContent sp={sp} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
