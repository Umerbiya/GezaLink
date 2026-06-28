import prisma from '@kiraylink/database/client';
import { Suspense } from 'react';
import { Prisma, ListingTier } from '@kiraylink/database';
import { sanitizeListings, type SanitizedListing } from '@/src/lib/data-masking';
import { FilterRibbon } from '@/src/components/properties/filter-ribbon';
import { SearchListingCard } from '@/src/components/properties/listing-card';
import { GridSkeleton } from '@/src/components/properties/grid-skeleton';
import { Map, SlidersHorizontal, Globe } from 'lucide-react';

export const dynamic = 'force-dynamic';

// ============================================================================
// TYPES
// ============================================================================

interface SearchPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

// ============================================================================
// SEO — generateMetadata
// ============================================================================

export async function generateMetadata({ searchParams }: SearchPageProps) {
  const p = await searchParams;
  const subCity = p.sub_city as string | undefined;

  let title = 'Search Properties | KirayLink';
  let description =
    'Discover verified properties across Addis Ababa. Filter by location, price, and listing tier.';

  if (subCity) {
    const city = subCity.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
    title = `Real Estate in ${city} | KirayLink`;
    description = `Browse premium apartments, houses, and commercial spaces in ${city}, Addis Ababa.`;
  }

  return { title, description };
}

// ============================================================================
// PAGE — Server Component
// ============================================================================

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const resolvedParams = await searchParams;
  const view = resolvedParams.view === 'map' ? 'map' : 'list';

  return (
    <div className="flex min-h-[calc(100vh-64px)] flex-col bg-slate-50">
      {/* ── Filter ribbon (Client Component, sticky) ─────────────────────── */}
      <FilterRibbon currentView={view} />

      {/* ── Page content ─────────────────────────────────────────────────── */}
      <main className="flex flex-1 flex-col w-full relative">
        <Suspense
          key={JSON.stringify(resolvedParams)}
          fallback={
            view === 'list' ? (
              <div className="w-full max-w-[1400px] mx-auto px-4 md:px-6 py-6">
                <GridSkeleton />
              </div>
            ) : (
              <div className="flex-1 w-full bg-slate-100 flex items-center justify-center min-h-[600px]">
                <Globe className="h-12 w-12 text-slate-300 animate-pulse" />
              </div>
            )
          }
        >
          {view === 'map' ? (
            <MapPlaceholder />
          ) : (
            <div className="w-full max-w-[1400px] mx-auto px-4 md:px-6 py-6 flex-1 flex flex-col">
              <SearchResults resolvedParams={resolvedParams} />
            </div>
          )}
        </Suspense>
      </main>
    </div>
  );
}

// ============================================================================
// FULL-BLEED MAP PLACEHOLDER
// ============================================================================

function MapPlaceholder() {
  return (
    <div className="flex-1 w-full flex items-center justify-center relative overflow-hidden bg-slate-100">
      {/* Map Grid Background */}
      <div 
        className="absolute inset-0 z-0 opacity-10" 
        style={{
          backgroundImage: `
            linear-gradient(rgba(79, 70, 229, 0.4) 1px, transparent 1px),
            linear-gradient(90deg, rgba(79, 70, 229, 0.4) 1px, transparent 1px)
          `,
          backgroundSize: '40px 40px'
        }}
      />
      
      {/* Central Content */}
      <div className="relative z-10 flex flex-col items-center justify-center text-center p-8 bg-white/80 backdrop-blur-md rounded-3xl border border-indigo-100 shadow-xl max-w-md w-full mx-4">
        <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-indigo-50 shadow-inner mb-6">
          <Map className="h-10 w-10 text-indigo-600" strokeWidth={1.5} />
        </div>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
          Interactive Map View Area
        </h2>
        <p className="mt-3 text-slate-500 font-medium leading-relaxed">
          Coming Soon in Phase 14
        </p>
        <p className="mt-3 text-sm text-slate-400 font-medium leading-relaxed">
          Geospatial property discovery with boundary highlighting and cluster pins.
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// SSR DATA FETCHING — async Server Component
// ============================================================================

async function SearchResults({
  resolvedParams,
}: {
  resolvedParams: { [key: string]: string | string[] | undefined };
}) {
  const subCityRaw = resolvedParams.sub_city as string | undefined;
  const tierRaw = resolvedParams.tier as string | undefined;
  const minPrice = resolvedParams.min_price as string | undefined;
  const maxPrice = resolvedParams.max_price as string | undefined;

  const page = Math.max(1, parseInt((resolvedParams.page as string) ?? '1', 10));
  const limit = 25; // 4-column grid fill + 1 for hasNextPage probe

  // Cast query string values to Prisma enum types only when valid
  const tierValues: ListingTier[] = ['tier_1_free', 'tier_2_premium'];
  const subCityValues: string[] = [
    'bole', 'yeka', 'kirkos', 'lideta', 'nifas_silk_lafto',
    'kolfe_keranio', 'gullele', 'arada', 'akaki_kality', 'lemi_kura',
  ];

  const subCity: string | undefined =
    subCityRaw && subCityValues.includes(subCityRaw)
      ? subCityRaw
      : undefined;

  const tier: ListingTier | undefined =
    tierRaw && tierRaw !== 'all' && tierValues.includes(tierRaw as ListingTier)
      ? (tierRaw as ListingTier)
      : undefined;

  // ── Build Prisma where clause — fully typed ────────────────────────────────
  const whereClause: Prisma.ListingWhereInput = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    status: { in: ['active', 'rented', 'sold'] as any[] },
    is_public: true,
    ...(subCity ? { sub_city: { name: { equals: subCity, mode: 'insensitive' } } } : {}),
    ...(tier ? { listing_tier: tier } : {}),
    ...(minPrice || maxPrice
      ? {
          price: {
            ...(minPrice && !isNaN(Number(minPrice))
              ? { gte: new Prisma.Decimal(minPrice) }
              : {}),
            ...(maxPrice && !isNaN(Number(maxPrice))
              ? { lte: new Prisma.Decimal(maxPrice) }
              : {}),
          },
        }
      : {}),
  };

  const rawListings = await prisma.listing.findMany({
    where: whereClause,
    include: {
      owner: { select: { full_name: true, phone_number: true } },
      property_metadata: true,
      media: { orderBy: { created_at: 'asc' } },
    },
    orderBy: [{ listing_tier: 'desc' }, { activated_at: 'desc' }],
    skip: (page - 1) * (limit - 1),
    take: limit,
  });

  const hasNextPage = rawListings.length === limit;
  const listingsToRender = hasNextPage ? rawListings.slice(0, -1) : rawListings;

  // Deliberately typed via eslint-disable once at the boundary — no `any` leak past here
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sanitized: SanitizedListing[] = sanitizeListings(listingsToRender as any);

  // ── Pagination params helper ───────────────────────────────────────────────
  function buildPageUrl(targetPage: number): string {
    const params = new URLSearchParams(
      Object.fromEntries(
        Object.entries(resolvedParams).filter(([, v]) => typeof v === 'string'),
      ) as Record<string, string>,
    );
    params.set('page', String(targetPage));
    return `/properties?${params.toString()}`;
  }

  // ── Empty state ────────────────────────────────────────────────────────────
  if (sanitized.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white min-h-[400px] mt-4">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-50 mb-4">
          <SlidersHorizontal size={28} className="text-slate-400" />
        </div>
        <p className="text-xl font-bold text-slate-800">No properties found</p>
        <p className="mt-2 text-base text-slate-500 max-w-sm text-center">
          We couldn't find any real estate matching your current filters. Try expanding your search area or price range.
        </p>
      </div>
    );
  }

  // ── Result count label ─────────────────────────────────────────────────────
  const displayCount = hasNextPage
    ? `${(page - 1) * (limit - 1) + limit - 1}+`
    : String((page - 1) * (limit - 1) + sanitized.length);

  return (
    <div className="flex flex-1 flex-col space-y-6">
      {/* Results meta bar */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-4">
        <h2 className="text-xl font-bold text-slate-900 tracking-tight">
          Properties for Sale & Rent in Addis Ababa
        </h2>
        <div className="flex items-center gap-3">
          <p className="text-sm font-medium text-slate-500">
            <span className="font-extrabold text-slate-900">{displayCount}</span> Results
          </p>
        </div>
      </div>

      {/* Card grid — 4 columns */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
        {sanitized.map((listing) => (
          <SearchListingCard key={listing.id} listing={listing} />
        ))}
      </div>

      {/* Pagination */}
      {(page > 1 || hasNextPage) && (
        <div className="flex items-center justify-center border-t border-slate-200 pt-8 mt-4 pb-8">
          <div className="flex items-center gap-2 bg-white rounded-full p-1 border border-slate-200 shadow-sm">
            {page > 1 ? (
              <a
                href={buildPageUrl(page - 1)}
                className="flex items-center justify-center px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 rounded-full transition-colors"
              >
                Previous
              </a>
            ) : (
              <span className="px-4 py-2 text-sm font-semibold text-slate-300 cursor-not-allowed">Previous</span>
            )}
            
            <span className="px-4 py-2 text-sm font-bold text-indigo-600 bg-indigo-50 rounded-full">
              Page {page}
            </span>

            {hasNextPage ? (
              <a
                href={buildPageUrl(page + 1)}
                className="flex items-center justify-center px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 rounded-full transition-colors"
              >
                Next
              </a>
            ) : (
              <span className="px-4 py-2 text-sm font-semibold text-slate-300 cursor-not-allowed">Next</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
