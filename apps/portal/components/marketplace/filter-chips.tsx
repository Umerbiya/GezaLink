'use client';

import { X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter, usePathname } from '@/i18n/navigation';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { formatEtb } from '@/lib/utils';
import type { SearchFilters } from '@/lib/marketplace-types';

const TYPE_LABEL: Record<string, string> = {
  house: 'House',
  apartment: 'Apartment',
  condo: 'Condo',
  commercial: 'Commercial',
  land: 'Land',
};
const AMENITY_LABEL: Record<string, string> = {
  has_parking: 'Parking',
  has_generator: 'Generator',
  has_water_tank: 'Water tank',
  has_elevator: 'Elevator',
  has_security_guard: 'Security',
  has_balcony_terrace: 'Balcony',
  is_furnished: 'Furnished',
};

interface Chip {
  key: string;
  label: string;
  next: SearchFilters;
}

/** Removable pills for the active filters. Hidden when nothing is active. */
export function FilterChips({ subCityNames }: { subCityNames?: Record<string, string> }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const f = parseSearchFilters(searchParams);

  const chips: Chip[] = [];
  const push = (key: string, label: string, patch: Partial<SearchFilters>) =>
    chips.push({ key, label, next: { ...f, ...patch } });

  if (f.purpose) push('purpose', f.purpose === 'sale' ? 'For Sale' : 'For Rent', { purpose: undefined });
  for (const t of f.property_type ?? []) {
    push(`type-${t}`, TYPE_LABEL[t] ?? t, {
      property_type: (f.property_type ?? []).filter((x) => x !== t),
    });
  }
  if (f.sub_city_id) {
    push('sub_city', subCityNames?.[f.sub_city_id] ?? 'Sub-city', { sub_city_id: undefined });
  }
  if (f.min_price != null || f.max_price != null) {
    const label =
      f.min_price != null && f.max_price != null
        ? `${formatEtb(f.min_price)} – ${formatEtb(f.max_price)}`
        : f.max_price != null
          ? `Up to ${formatEtb(f.max_price)}`
          : `From ${formatEtb(f.min_price!)}`;
    push('price', label, { min_price: undefined, max_price: undefined });
  }
  if (f.bedrooms != null) push('bedrooms', `${f.bedrooms}+ bed`, { bedrooms: undefined });
  if (f.bathrooms != null) push('bathrooms', `${f.bathrooms}+ bath`, { bathrooms: undefined });
  if (f.min_area != null || f.max_area != null) {
    push('area', 'Area', { min_area: undefined, max_area: undefined });
  }
  for (const key of Object.keys(AMENITY_LABEL) as (keyof SearchFilters)[]) {
    if (f[key]) push(String(key), AMENITY_LABEL[String(key)], { [key]: undefined });
  }

  if (chips.length === 0) return null;

  const apply = (next: SearchFilters) =>
    router.push({ pathname, query: filtersToQuery({ ...next, sort: f.sort, q: f.q }) });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((c) => (
        <button
          key={c.key}
          type="button"
          onClick={() => apply(c.next)}
          className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 py-1 pl-3 pr-2 text-xs font-medium hover:bg-muted"
        >
          {c.label}
          <X className="size-3.5 text-muted-foreground" />
        </button>
      ))}
      <button
        type="button"
        onClick={() => router.push({ pathname, query: f.q ? { q: f.q } : {} })}
        className="text-xs font-medium text-primary hover:underline"
      >
        Clear all
      </button>
    </div>
  );
}
