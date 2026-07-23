/**
 * Client-safe marketplace types. Mirrors the shapes returned by the
 * `server-only` actions in `@Gezalink/api/public/*` (search / listing-detail)
 * so client components and Zustand stores can be typed without importing a
 * `server-only` module into the browser bundle. Server pages pass the real API
 * results here — they are structurally compatible (extra fields are allowed).
 */

export type SearchPropertyType = 'house' | 'apartment' | 'condo' | 'commercial' | 'land';
export type SearchPurpose = 'sale' | 'rent';
export type SearchSort = 'newest' | 'price_asc' | 'price_desc' | 'relevance';
export type SearchTier = 'all' | 'free' | 'premium';

export interface SearchFilters {
  q?: string;
  property_type?: SearchPropertyType[];
  purpose?: SearchPurpose;
  sub_city_id?: string;
  min_price?: number;
  max_price?: number;
  bedrooms?: number; // 4 means "4+"
  bathrooms?: number; // 3 means "3+"
  min_area?: number;
  max_area?: number;
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  is_furnished?: boolean;
  tier?: SearchTier;
  sort?: SearchSort;
}

/** Card projection — the common denominator of SearchListingResult + SimilarListing. */
export interface PropertyCardData {
  id: string;
  title: string;
  price: string;
  property_type: string;
  purpose: string;
  listing_tier: string;
  is_boosted: boolean;
  sub_city: { id: string; name: string };
  primary_image_url: string | null;
  bedrooms: number;
  bathrooms: number;
  area_sqm: string | null;
  is_furnished: boolean;
}

/** A guest saved search awaiting sync to `SavedSearch` on login (§2.6). */
export interface SavedSearchDraft {
  id: string;
  name: string;
  filters: SearchFilters;
  createdAt: string;
}

export interface GuestContactInfo {
  name: string;
  phone: string;
  email: string;
}
