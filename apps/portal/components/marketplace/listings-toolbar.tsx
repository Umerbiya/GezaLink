import { FilterSheet } from '@/components/marketplace/filter-sheet';
import { FilterChips } from '@/components/marketplace/filter-chips';
import { SaveSearchButton } from '@/components/marketplace/save-search-button';
import { SearchBar } from '@/components/marketplace/search-bar';
import { SortMenu } from '@/components/marketplace/sort-menu';
import { TypeChips } from '@/components/marketplace/type-chips';
import { UrlPurposeTabs } from '@/components/marketplace/purpose-tabs';
import { ViewToggle } from '@/components/marketplace/view-toggle';
import { cn } from '@/lib/utils';

/**
 * The one search toolbar for `/listings` and `/map`, so the two surfaces cannot drift apart.
 *
 *   page: [Buy|Rent] [Search ········] [Filters n] [Sort] [Grid|Map]
 *         (type chips)
 *         (active filter chips · Clear all · Save search)
 *   map:  [Search ···········] [Filters n]  (Sort moves next to the result count)
 *         (type chips)  (active chips)
 *
 * Every control is 40 px tall with one radius. The control row sticks under the header from `md`;
 * the chip rows scroll away, so a refined search never costs more than one row of the viewport.
 * No hooks of its own: usable from a server page and from the client map view.
 */
export function ListingsToolbar({
  subCities,
  variant = 'page',
  className,
}: {
  subCities: { id: string; name: string }[];
  variant?: 'page' | 'map';
  className?: string;
}) {
  const subCityNames = Object.fromEntries(subCities.map((s) => [s.id, s.name]));
  const isMap = variant === 'map';

  return (
    <div className={className}>
      <div
        className={cn(
          'flex flex-wrap items-center gap-2 py-3 md:gap-3',
          !isMap &&
            'md:sticky md:top-(--header-h) z-(--z-bar) md:-mx-6 md:border-b md:border-border md:bg-background/90 md:px-6 md:backdrop-blur lg:-mx-8 lg:px-8',
        )}
      >
        {!isMap && <UrlPurposeTabs />}
        <SearchBar className={cn('order-last w-full', isMap ? 'order-first flex-1' : 'md:order-none md:w-auto md:min-w-72 md:flex-1')} />
        <FilterSheet subCities={subCities} />
        {!isMap && <SortMenu />}
        {!isMap && <ViewToggle current="grid" className="ml-auto md:ml-0" />}
        {/* Below `lg` the map page has its own list/map pane switch. */}
        {isMap && <ViewToggle current="map" className="hidden lg:inline-flex" />}
      </div>

      <div className="mt-1">
        <TypeChips />
      </div>

      <div className="mt-3 empty:hidden">
        <FilterChips subCityNames={subCityNames}>
          <SaveSearchButton />
        </FilterChips>
      </div>
    </div>
  );
}
