'use client';

import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter, usePathname } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { formatEtb } from '@/lib/utils';
import type { SearchFilters } from '@/lib/marketplace-types';

/** Chip labels reuse the shared `card.*` / `amenities.*` catalogs (see FilterSheet). */
const TYPE_KEY: Record<string, string> = {
  house: 'typeHouse',
  apartment: 'typeApartment',
  condo: 'typeCondo',
  commercial: 'typeCommercial',
  land: 'typeLand',
};
const AMENITY_KEY: Record<string, string> = {
  has_parking: 'parking',
  has_generator: 'generator',
  has_water_tank: 'waterTank',
  has_elevator: 'elevator',
  has_security_guard: 'securityGuard',
  has_balcony_terrace: 'balconyTerrace',
  is_furnished: 'furnished',
};

interface Chip {
  key: string;
  label: string;
  next: SearchFilters;
}

/**
 * Removable pills for the active filters, with "Clear all". Hidden when nothing is active.
 * `children` render at the end of the row (the toolbar puts "Save search" there).
 */
export function FilterChips({
  subCityNames,
  children,
}: {
  subCityNames?: Record<string, string>;
  children?: React.ReactNode;
}) {
  const t = useTranslations('listings');
  const tCard = useTranslations('card');
  const tAmenity = useTranslations('amenities');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const f = parseSearchFilters(searchParams);

  const chips: Chip[] = [];
  const push = (key: string, label: string, patch: Partial<SearchFilters>) =>
    chips.push({ key, label, next: { ...f, ...patch } });

  if (f.purpose) {
    push('purpose', f.purpose === 'sale' ? tCard('forSale') : tCard('forRent'), { purpose: undefined });
  }
  for (const ty of f.property_type ?? []) {
    push(`type-${ty}`, TYPE_KEY[ty] ? tCard(TYPE_KEY[ty]) : ty, {
      property_type: (f.property_type ?? []).filter((x) => x !== ty),
    });
  }
  if (f.sub_city_id) {
    push('sub_city', subCityNames?.[f.sub_city_id] ?? t('filters.subCity'), { sub_city_id: undefined });
  }
  if (f.min_price != null || f.max_price != null) {
    const label =
      f.min_price != null && f.max_price != null
        ? `${formatEtb(f.min_price)} – ${formatEtb(f.max_price)}`
        : f.max_price != null
          ? t('filters.upTo', { amount: formatEtb(f.max_price) })
          : t('filters.from', { amount: formatEtb(f.min_price!) });
    push('price', label, { min_price: undefined, max_price: undefined });
  }
  if (f.bedrooms != null) {
    push('bedrooms', t('filters.bedsPlus', { count: f.bedrooms }), { bedrooms: undefined });
  }
  if (f.bathrooms != null) {
    push('bathrooms', t('filters.bathsPlus', { count: f.bathrooms }), { bathrooms: undefined });
  }
  if (f.min_area != null || f.max_area != null) {
    push('area', t('filters.areaChip'), { min_area: undefined, max_area: undefined });
  }
  for (const key of Object.keys(AMENITY_KEY) as (keyof SearchFilters)[]) {
    if (f[key]) push(String(key), tAmenity(AMENITY_KEY[String(key)]), { [key]: undefined });
  }

  if (chips.length === 0 && !children) return null;

  const apply = (next: SearchFilters) =>
    router.push({ pathname, query: filtersToQuery({ ...next, sort: f.sort, q: f.q }) });

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('filters.activeAria')}>
      {chips.map((c) => (
        <Button
          key={c.key}
          type="button"
          variant="secondary"
          size="sm"
          shape="pill"
          onClick={() => apply(c.next)}
          aria-label={t('filters.removeChip', { label: c.label })}
          // 28 px visible, 40 px hit area: the pseudo-element is the extra reach.
          className="relative h-7 gap-1 pr-2 pl-3 text-xs after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-['']"
        >
          {c.label}
          <X className="text-muted-foreground" aria-hidden />
        </Button>
      ))}
      {chips.length > 0 && (
        <Button
          type="button"
          variant="brand-link"
          size="sm"
          onClick={() => router.push({ pathname, query: f.q ? { q: f.q } : {} })}
          className="relative h-7 px-1 text-xs after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-['']"
        >
          {t('filters.clearAll')}
        </Button>
      )}
      {children}
    </div>
  );
}
