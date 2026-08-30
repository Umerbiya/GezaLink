'use client';

import { useTranslations } from 'next-intl';
import { House, Building2, Building, Store, Trees, LayoutGrid, type LucideIcon } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter, usePathname } from '@/i18n/navigation';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import type { SearchPropertyType } from '@/lib/marketplace-types';

/** Labels reuse the shared `card.*` catalog (see FilterSheet / FilterChips). */
const TYPES: { value: SearchPropertyType; key: string; icon: LucideIcon }[] = [
  { value: 'house', key: 'typeHouse', icon: House },
  { value: 'apartment', key: 'typeApartment', icon: Building2 },
  { value: 'condo', key: 'typeCondo', icon: Building },
  { value: 'commercial', key: 'typeCommercial', icon: Store },
  { value: 'land', key: 'typeLand', icon: Trees },
];

/**
 * Explore-style quick property-type chips (E1). Toggles membership of
 * `property_type` in the URL so the row stays in sync with the full filter sheet;
 * "All" clears the type filter entirely. Selecting a type resets pagination by
 * navigating fresh (no cursor carried).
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

  const toggle = (value: SearchPropertyType) =>
    go(selected.includes(value) ? selected.filter((t) => t !== value) : [...selected, value]);

  const chip = (active: boolean) =>
    cn(
      'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-medium transition-colors',
      active
        ? 'border-brand bg-brand text-primary-foreground'
        : 'border-border bg-background text-muted-foreground hover:bg-muted',
    );

  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <button type="button" onClick={() => go([])} className={chip(selected.length === 0)}>
        <LayoutGrid className="size-4" /> {tListings('filters.any')}
      </button>
      {TYPES.map(({ value, key, icon: Icon }) => (
        <button key={value} type="button" onClick={() => toggle(value)} className={chip(selected.includes(value))}>
          <Icon className="size-4" /> {t(key)}
        </button>
      ))}
    </div>
  );
}
