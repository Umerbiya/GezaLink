'use client';

import { useTranslations } from 'next-intl';
import { House, Building2, Building, Store, Trees, LayoutGrid, type LucideIcon } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter, usePathname } from '@/i18n/navigation';
import { ChoiceGroup, type Choice } from '@/components/marketplace/choice-group';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import type { SearchPropertyType } from '@/lib/marketplace-types';

/** Labels reuse the shared `card.*` catalog (see FilterSheet / FilterChips). */
const TYPES: { value: SearchPropertyType; key: string; icon: LucideIcon }[] = [
  { value: 'house', key: 'typeHouse', icon: House },
  { value: 'apartment', key: 'typeApartment', icon: Building2 },
  { value: 'condo', key: 'typeCondo', icon: Building },
  { value: 'commercial', key: 'typeCommercial', icon: Store },
  { value: 'land', key: 'typeLand', icon: Trees },
];

type ChipValue = SearchPropertyType | 'all';

/**
 * Quick property-type chips. Toggles membership of `property_type` in the URL so the row stays in
 * sync with the filter sheet; "All" clears the type filter. Selecting a type navigates fresh (no
 * cursor carried). A single scrolling row on narrow screens, fading out at the right edge to say
 * there is more.
 */
export function TypeChips() {
  const t = useTranslations('card');
  const tListings = useTranslations('listings');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const f = parseSearchFilters(searchParams);
  const selected = f.property_type ?? [];

  const go = (types: SearchPropertyType[]) =>
    router.push({ pathname, query: filtersToQuery({ ...f, property_type: types }) });

  const choices: Choice<ChipValue>[] = [
    {
      value: 'all',
      label: (
        <>
          <LayoutGrid aria-hidden /> {tListings('filters.any')}
        </>
      ),
    },
    ...TYPES.map(({ value, key, icon: Icon }) => ({
      value,
      label: (
        <>
          <Icon aria-hidden /> {t(key)}
        </>
      ),
    })),
  ];

  return (
    // The row scrolls sideways on a phone, so it must be reachable by keyboard (axe: scrollable-region-focusable).
    <div tabIndex={0} role="region" aria-label={tListings('filters.propertyType')} className="-mx-4 overflow-x-auto px-4 pb-1 [mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)] [scrollbar-width:none] sm:mx-0 sm:px-0 sm:[mask-image:none] [&::-webkit-scrollbar]:hidden">
      <ChoiceGroup<ChipValue>
        multiple
        pill
        choices={choices}
        value={selected.length ? selected : ['all']}
        onChange={(next) => {
          const hadAll = selected.length === 0;
          if (next.includes('all') && !hadAll) return go([]);
          go(next.filter((v): v is SearchPropertyType => v !== 'all'));
        }}
        className="w-max flex-nowrap [&>*]:gap-1.5"
      />
    </div>
  );
}
