import { messages, type MessageKey } from '@/i18n/messages';
import type { PropertyType } from '@/types/property';

/** The amenity switches the smart search filters on (`has_*` and `is_furnished`, the server's own column names). */
export type AmenityFilter =
  | 'has_parking'
  | 'has_generator'
  | 'has_water_tank'
  | 'has_elevator'
  | 'has_security_guard'
  | 'has_balcony_terrace'
  | 'is_furnished';

export type ListingPurpose = 'rent' | 'sale';

export interface SearchFilters {
  text: string;
  types: PropertyType[];
  purpose?: ListingPurpose;
  priceMin?: number;
  priceMax?: number;
  areaMin?: number;
  areaMax?: number;
  minBeds?: number;
  minBaths?: number;
  subcity?: string;
  // Smart search (flag `v2_smart_search`). All optional, so a search an older build saved still reads, and an older build ignores them.
  /** The picked sub-city's id (`subcity` keeps its name for the labels). */
  subCityId?: string;
  cityId?: string;
  /** A neighborhood inside the sub-city, as listers name it. */
  neighborhood?: string;
  amenities?: AmenityFilter[];
  /** Only listers with a Verified Owner or Verified Agency badge. */
  verifiedOnly?: boolean;
}

/** A stored search + "notify me when matching listings appear" (project.md §4.6). */
export type AlertFrequency = import('@Gezalink/api-client').savedSearchAlerts.AlertFrequency;

export interface SavedSearch {
  id: string;
  name: string;
  filters: SearchFilters;
  notify: boolean;
  /** S6.4: how often the search may alert; kept in `filters` next to `notify` (`savedSearchAlerts`). */
  frequency: AlertFrequency;
  lastNotifiedAt: number | null;
  createdAt: number;
}

export function emptyFilters(): SearchFilters {
  return { text: '', types: [] };
}

export function filtersAreEmpty(f: SearchFilters): boolean {
  return f.text.trim().length === 0 && countActiveFilters(f) === 0;
}

/** Number of active constraints (drives the "Filters (n)" badge). Excludes free text. */
export function countActiveFilters(f: SearchFilters): number {
  let n = 0;
  if (f.types.length) n += 1;
  if (f.purpose) n += 1;
  if (f.priceMin != null || f.priceMax != null) n += 1;
  if (f.areaMin != null || f.areaMax != null) n += 1;
  if (f.minBeds != null) n += 1;
  if (f.minBaths != null) n += 1;
  if (f.subcity || f.subCityId) n += 1;
  if (f.neighborhood) n += 1;
  if (f.amenities?.length) n += 1;
  if (f.verifiedOnly) n += 1;
  return n;
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

const english: Translate = (key, params = {}) =>
  String(messages.en[key]).replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));

const typeName = (type: PropertyType, t: Translate) => t(`wizard.type.${type.toLowerCase()}` as MessageKey);

/** Human summary of a filter set, in the reader's language when `t` is given. */
export function describeFilters(f: SearchFilters, t: Translate = english): string {
  const parts: string[] = [];
  if (f.purpose) parts.push(t(f.purpose === 'rent' ? 'filters.forRent' : 'filters.forSale'));
  if (f.types.length) parts.push(f.types.map((type) => typeName(type, t)).join(', '));
  if (f.minBeds != null) parts.push(t('filters.bedCount', { count: f.minBeds }));
  if (f.minBaths != null) parts.push(t('filters.bathCount', { count: f.minBaths }));
  if (f.priceMin != null || f.priceMax != null) {
    const lo = f.priceMin != null ? f.priceMin.toLocaleString() : '0';
    const hi = f.priceMax != null ? f.priceMax.toLocaleString() : '∞';
    parts.push(`${lo}–${hi} ETB`);
  }
  if (f.areaMin != null || f.areaMax != null) {
    const lo = f.areaMin != null ? f.areaMin.toLocaleString() : '0';
    const hi = f.areaMax != null ? f.areaMax.toLocaleString() : '∞';
    parts.push(`${lo}–${hi} m²`);
  }
  if (f.subcity) parts.push(f.subcity);
  if (f.neighborhood) parts.push(f.neighborhood);
  if (f.verifiedOnly) parts.push(t('filters.verifiedListers'));
  if (f.text.trim()) parts.push(`“${f.text.trim()}”`);
  return parts.length ? parts.join(' · ') : t('filters.allListings');
}

/** Suggested default name when saving a search. */
export function suggestSearchName(f: SearchFilters, t: Translate = english): string {
  const place = f.subcity || f.text.trim();
  if (f.types.length === 1 && place) return t('saveSearch.typeIn', { type: typeName(f.types[0]!, t), place });
  if (f.types.length >= 1) return f.types.map((type) => typeName(type, t)).join(' & ');
  if (f.subcity) return t('saveSearch.homesIn', { place: f.subcity });
  if (f.text.trim()) return f.text.trim();
  return t('filters.allListings');
}
