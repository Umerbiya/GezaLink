// ============================================================================
// PUBLIC LISTING TYPES — zero dependencies, safe for import anywhere
// ============================================================================
// Import this file from both Server and Client Components for type-only usage.
// The actual data fetching (prisma/pg) is in public-listings.ts (server only).
// ============================================================================

export type PropertyType = 'house' | 'apartment' | 'condo' | 'commercial' | 'land';
export type ListingPurpose = 'sale' | 'rent';
export type ListingTier = 'tier_1_free' | 'tier_2_premium';

export interface PublicListing {
  id: string;
  title: string;
  price: string;
  property_type: PropertyType;
  purpose: ListingPurpose;
  listing_tier: ListingTier;
  is_boosted: boolean;
  sub_city: { id: string; name: string };
  primary_image_url: string | null;
  bedrooms: number;
  bathrooms: number;
  area_sqm: string | null;
  activated_at: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}

export interface SubCityCount {
  id: string;
  name: string;
  listing_count: number;
}

export interface PlatformStats {
  active_listings: number;
  closed_deals: number;
  registered_brokers: number;
}
