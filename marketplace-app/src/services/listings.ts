import type { Property, PropertyType } from '@/types/property';

/** Pure listing selectors, applied to whatever set the ListingsProvider holds. */

export interface ListingQuery {
  text?: string;
  types?: PropertyType[];
  purpose?: 'rent' | 'sale';
  priceMin?: number;
  priceMax?: number;
  areaMin?: number;
  areaMax?: number;
  minBeds?: number;
  minBaths?: number;
  subcity?: string;
  /** Smart search only (`src/lib/search-query.ts`); the legacy feed and `matches` ignore them. */
  subCityId?: string;
  cityId?: string;
  neighborhood?: string;
  amenities?: import('@/types/search').AmenityFilter[];
  verifiedOnly?: boolean;
}

function matches(p: Property, query: ListingQuery): boolean {
  const { text, types, purpose, priceMin, priceMax, areaMin, areaMax, minBeds, minBaths, subcity } =
    query;
  if (types && types.length > 0 && !types.includes(p.type)) return false;
  if (purpose && p.priceUnit !== (purpose === 'rent' ? 'month' : 'sale')) return false;
  if (priceMin != null && p.price < priceMin) return false;
  if (priceMax != null && p.price > priceMax) return false;
  if (areaMin != null && p.areaSqm < areaMin) return false;
  if (areaMax != null && p.areaSqm > areaMax) return false;
  if (minBeds != null && p.beds < minBeds) return false;
  if (minBaths != null && p.baths < minBaths) return false;
  if (subcity && !p.subcity.toLowerCase().includes(subcity.toLowerCase())) return false;
  if (text && text.trim().length > 0) {
    const haystack = `${p.title} ${p.subcity} ${p.city} ${p.type}`.toLowerCase();
    if (!haystack.includes(text.trim().toLowerCase())) return false;
  }
  return true;
}

export function filterListings(all: Property[], query: ListingQuery = {}): Property[] {
  return all.filter((p) => matches(p, query));
}

/** "Featured Listings" = active boosts, excluding demoted ones (project.md §4.2, §5.3, §6.6). */
export function featuredFrom(all: Property[]): Property[] {
  return all.filter((p) => p.boosted && !p.isDemoted);
}

const ENDING_SOON_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Minimal shape needed to evaluate a discount — satisfied by both `Property` and `MyListing`. */
export interface DiscountLike {
  price: number;
  discountPrice?: number;
  discountExpiresAt?: string;
}

/**
 * Whether a listing currently has an active, unexpired price drop. Always derived
 * from the raw timestamp against the current clock — never trust a cached boolean,
 * since a stale fetch/offline cache could otherwise show an expired discount as live.
 */
export function isDiscountActive(p: DiscountLike, now: number = Date.now()): boolean {
  return p.discountPrice != null && p.discountExpiresAt != null && new Date(p.discountExpiresAt).getTime() > now;
}

/** Percentage off asking price for an active discount; `undefined` if there is none. */
export function discountPercent(p: DiscountLike, now: number = Date.now()): number | undefined {
  if (!isDiscountActive(p, now) || p.discountPrice == null || p.price <= 0) return undefined;
  return Math.round((1 - p.discountPrice / p.price) * 100);
}

/** Active discounts expiring within the next 24 hours, soonest first. */
function endingSoonFrom(all: Property[], now: number = Date.now()): Property[] {
  return all
    .filter((p) => isDiscountActive(p, now) && !p.isDemoted)
    .filter((p) => new Date(p.discountExpiresAt as string).getTime() - now <= ENDING_SOON_WINDOW_MS)
    .sort((a, b) => new Date(a.discountExpiresAt as string).getTime() - new Date(b.discountExpiresAt as string).getTime());
}

/** Active discounts with more than 24 hours left, biggest discount first. */
function priceDropsFrom(all: Property[], now: number = Date.now()): Property[] {
  return all
    .filter((p) => isDiscountActive(p, now) && !p.isDemoted)
    .filter((p) => new Date(p.discountExpiresAt as string).getTime() - now > ENDING_SOON_WINDOW_MS)
    .sort((a, b) => (discountPercent(b, now) ?? 0) - (discountPercent(a, now) ?? 0));
}

export type DiscountSectionKey = 'endingSoon' | 'priceDrops';

interface DiscountSection {
  key: DiscountSectionKey;
  data: Property[];
}

/**
 * Curated "Discounts" for the tenant: real, time-limited price drops only (ending-soon
 * ahead of longer-running ones). Demoted listings never qualify. Only non-empty
 * sections are returned, in display order.
 */
export function buildDiscountSections(all: Property[], now: number = Date.now()): DiscountSection[] {
  const ordered: DiscountSection[] = [
    { key: 'endingSoon', data: endingSoonFrom(all, now) },
    { key: 'priceDrops', data: priceDropsFrom(all, now) },
  ];
  return ordered.filter((s) => s.data.length > 0);
}

export function findListing(all: Property[], id: string): Property | undefined {
  return all.find((p) => p.id === id);
}
