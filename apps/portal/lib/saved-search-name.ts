import type { SearchFilters } from '@/lib/marketplace-types';

const TYPE_LABELS: Record<string, string> = {
  house: 'Houses',
  apartment: 'Apartments',
  condo: 'Condos',
  commercial: 'Commercial',
  land: 'Land',
};

/**
 * Deterministic, human-readable name for a guest saved search (§3.5). Used when
 * the user saves without typing a name — `SavedSearch.name` is required, so the
 * sync (P2) needs a value. English for now; a locale-aware variant lands with
 * the P4 i18n pass. Kept pure so it's unit-testable.
 */
export function buildSavedSearchName(
  filters: SearchFilters,
  subCityName?: string | null,
): string {
  const parts: string[] = [];

  const types = (filters.property_type ?? []).map((t) => TYPE_LABELS[t] ?? t);
  parts.push(types.length ? types.join('/') : 'Properties');

  if (filters.purpose) parts.push(filters.purpose === 'sale' ? 'for sale' : 'for rent');
  if (subCityName) parts.push(`in ${subCityName}`);
  if (filters.bedrooms) parts.push(`· ${filters.bedrooms}+ bed`);

  if (filters.max_price) parts.push(`· under ${formatCompact(filters.max_price)}`);
  else if (filters.min_price) parts.push(`· from ${formatCompact(filters.min_price)}`);

  const name = parts.join(' ').replace(/\s+·/g, ' ·').trim();
  return name.length > 80 ? `${name.slice(0, 79)}…` : name;
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}k`;
  return String(n);
}
