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

/** "Open to offers" = owner marked the asking price negotiable; demoted listings excluded. */
export function negotiableFrom(all: Property[]): Property[] {
  return all.filter((p) => p.isNegotiable && !p.isDemoted);
}

/** Ownership-verified listings; demoted ones excluded. */
export function verifiedFrom(all: Property[]): Property[] {
  return all.filter((p) => p.verified && !p.isDemoted);
}

export type DealSectionKey = 'offers' | 'featured' | 'verified';

export interface DealSection {
  key: DealSectionKey;
  data: Property[];
}

/**
 * Curated "Deals" for the tenant, built from existing listing signals (no discount data
 * exists in the schema). Each listing lands in ONE section by priority — offers (the truest
 * value signal) > featured > verified — so nothing appears twice. Demoted listings never
 * qualify. Only non-empty sections are returned, in display order.
 */
export function buildDealSections(all: Property[]): DealSection[] {
  const seen = new Set<string>();
  const take = (candidates: Property[]): Property[] => {
    const out: Property[] = [];
    for (const p of candidates) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
    return out;
  };

  const ordered: DealSection[] = [
    { key: 'offers', data: take(negotiableFrom(all)) },
    { key: 'featured', data: take(featuredFrom(all)) },
    { key: 'verified', data: take(verifiedFrom(all)) },
  ];
  return ordered.filter((s) => s.data.length > 0);
}

export function findListing(all: Property[], id: string): Property | undefined {
  return all.find((p) => p.id === id);
}
