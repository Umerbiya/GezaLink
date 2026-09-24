import { setRequestLocale, getTranslations } from 'next-intl/server';
import { SearchX } from 'lucide-react';
import { searchListings, getActiveDiscountCount } from '@Gezalink/api/public/search';
import { parseSearchFilters } from '@/lib/search-params';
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
import { Link } from '@/i18n/navigation';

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

  const sp = await searchParams;
  const filters = parseSearchFilters(sp);
  const [{ items, nextCursor, total }, discountCount] = await Promise.all([
    searchListings(filters as Parameters<typeof searchListings>[0], undefined),
    getActiveDiscountCount(),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Toolbar */}
      <div className="space-y-4">
        <SearchBar />
        <TypeChips />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FilterSheet />
            <p className="text-sm text-muted-foreground">
              {total.toLocaleString()} {total === 1 ? 'result' : 'results'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <SaveSearchButton />
            <FindMeSearchButton />
            <SortMenu />
          </div>
        </div>
        <FilterChips />
      </div>

      {/* Explore banners — imminent viewing (client island, guest-safe) + live deals */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <NextViewingBanner />
        <DiscountsBanner count={discountCount} />
      </div>

      {/* Results */}
      <div className="mt-6">
        {total === 0 ? (
          <div className="grid place-items-center rounded-xl border border-dashed border-border py-20 text-center">
            <SearchX className="size-10 text-muted-foreground" />
            <p className="mt-4 text-lg font-medium">{t('noResults')}</p>
            {/* The one moment the customer has literally just proved they can't
                find it themselves — Phase 4's whole premise. */}
            <div className="mt-4">
              <FindMeSearchButton />
            </div>
            <Link href="/listings" className="mt-3 text-sm font-medium text-primary hover:underline">
              Clear filters
            </Link>
          </div>
        ) : (
          <>
            <PropertyGrid items={items} />
            <LoadMoreListings filters={filters} initialCursor={nextCursor} />
          </>
        )}
      </div>
    </div>
  );
}
