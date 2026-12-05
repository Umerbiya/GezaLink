/**
 * Client-safe marketplace types. Mirrors the shapes returned by the
 * `server-only` actions in `@Gezalink/api/public/*` (search / listing-detail)
 * so client components and Zustand stores can be typed without importing a
 * `server-only` module into the browser bundle. Server pages pass the real API
 * results here — they are structurally compatible (extra fields are allowed).
 */

import type { SavedSearchAlertFields } from '@Gezalink/core-sdk/saved-searches';

export type SearchPropertyType = 'house' | 'apartment' | 'condo' | 'commercial' | 'land';
export type SearchPurpose = 'sale' | 'rent';
export type SearchSort = 'newest' | 'price_asc' | 'price_desc' | 'relevance';

export interface SearchFilters {
  q?: string;
  property_type?: SearchPropertyType[];
  purpose?: SearchPurpose;
  sub_city_id?: string;
  /** S6.6: set only by a landing page (every sub-city of one city); the URL parser never emits it. */
  city_id?: string;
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
  sort?: SearchSort;
}

/**
 * Card projection — the common denominator of SearchListingResult + SimilarListing.
 * The mobile-parity card fields (city, kitchens, verified, status …) are
 * OPTIONAL: `searchListings` supplies them, while the leaner SimilarListing /
 * getListingCardsByIds projections omit them and the card degrades gracefully
 * (no verified/status badge) when they're absent.
 */
export interface PropertyCardData {
  id: string;
  title: string;
  price: string;
  property_type: string;
  purpose: string;
  sub_city: { id: string; name: string };
  /** City name for the "subcity, city" location line (L2). */
  city_name?: string | null;
  primary_image_url: string | null;
  /**
   * Up to a handful of image keys (cover first) for the card's swipeable carousel (L3).
   * OPTIONAL: only `searchListings` supplies them; leaner projections (SimilarListing,
   * getListingCardsByIds) omit it and the card falls back to the single cover image.
   */
  image_urls?: string[];
  bedrooms: number;
  bathrooms: number;
  kitchens?: number | null;
  area_sqm: string | null;
  is_furnished: boolean;
  /** Owner-flagged "open to offers" (L1/G6 card affordance). */
  is_negotiable?: boolean;
  /** `verified_owner` / `verified_agency`: a moderator approved the lister's document (D17, S3.4). Derived in the database, never stored. */
  trust_badges?: string[];
  /** `under_offer` / `price_reduced`: the listing's own state (D17). */
  listing_badges?: string[];
  /** Listing lifecycle status; an Under offer / Sold / Rented card badge shows for non-active rows (L10, S2.4). */
  status?: string;
  /** ISO activation time; drives the card's "New" badge. */
  activated_at?: string | null;
}

/** A guest saved search awaiting sync to `SavedSearch` on login (§2.6). */
export interface SavedSearchDraft {
  id: string;
  name: string;
  /** The search plus how often it may alert (S6.3: `alert_frequency` / `notify` live inside the stored filters). */
  filters: SearchFilters & SavedSearchAlertFields;
  createdAt: string;
}

export interface GuestContactInfo {
  name: string;
  phone: string;
  email: string;
}
