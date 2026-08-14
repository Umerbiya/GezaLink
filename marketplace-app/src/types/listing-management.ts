import type { PropertyType } from './property';

/** A city option for the city selector. */
export interface CityOption {
  id: string;
  name: string;
}

/** A sub-city option for the listing-location picker (`mobile_sub_cities`). */
export interface SubCityOption {
  id: string;
  cityId: string;
  subcityName: string;
  cityName: string;
}

export type ConstructionStatus = 'off_plan' | 'under_construction' | 'ready_to_move';

export const CONSTRUCTION_STATUS_OPTIONS: { value: ConstructionStatus; label: string }[] = [
  { value: 'ready_to_move', label: 'Ready to Move' },
  { value: 'under_construction', label: 'Under Construction' },
  { value: 'off_plan', label: 'Off Plan' },
];

export type ListingPurpose = 'rent' | 'sale';

/** Backend enum values for `property_type` (lowercase), paired with UI labels. */
export const PROPERTY_TYPE_OPTIONS: { value: string; label: PropertyType }[] = [
  { value: 'house', label: 'House' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'condo', label: 'Condo' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'land', label: 'Land' },
];

export type ListingStatus =
  | 'draft'
  | 'pending_verification'
  | 'active'
  // Single-unit listing with an accepted offer, locked from new offers pending
  // lease. Reopened to `active` only by the fall-through flow (P1).
  | 'reserved'
  | 'rented'
  | 'sold'
  | 'expired'
  | 'closed';

/** One of the caller's own listings, as returned by `get_my_listings`. */
export interface MyListing {
  id: string;
  title: string;
  price: number;
  purpose: ListingPurpose;
  propertyType: string;
  status: ListingStatus;
  isPublic: boolean;
  isBoosted: boolean;
  isDemoted: boolean;
  createdAt: string;
  /** When the 30/60-day renewal clock was last reset (ISO), if ever. */
  lastRenewedAt?: string;
  /** When the listing first went live (ISO), if ever. */
  activatedAt?: string;
  subcityName: string;
  coverUrl?: string;
  /** Time-limited discounted price (ETB), if a discount is active/scheduled. */
  discountPrice?: number;
  /** ISO timestamp the discount price stops applying. */
  discountExpiresAt?: string;
}

/** Full listing fields for the edit form (`owner_get_listing`). */
export interface EditableListing {
  id: string;
  title: string;
  description?: string;
  price: number;
  propertyType: string;
  purpose: ListingPurpose;
  subCityId: string;
  status: ListingStatus;
  isNegotiable: boolean;
  constructionStatus: ConstructionStatus;
  bedrooms: number;
  bathrooms: number;
  kitchens?: number;
  areaSqm?: number;
  floorCount: number;
  woreda?: string;
  nearbySchools?: string[];
  nearbyHospitals?: string[];
  nearbyMarkets?: string[];
  lat?: number;
  lng?: number;
  isFurnished: boolean;
  hasParking: boolean;
  hasGenerator: boolean;
  hasWaterTank: boolean;
  hasElevator: boolean;
  hasSecurityGuard: boolean;
  hasBalconyTerrace: boolean;
  /** Time-limited discounted price (ETB); requires `discountExpiresAt` when set. */
  discountPrice?: number;
  /** ISO timestamp the discount price stops applying. */
  discountExpiresAt?: string;
}

/** One saved listing photo, as returned by `owner_list_listing_media`. */
export interface ListingMediaItem {
  id: string;
  url: string;
  isPrimary: boolean;
  sortOrder: number;
}

/** A geographic point chosen on the map picker. */
export interface LatLng {
  lat: number;
  lng: number;
}

/** Input for `owner_create_listing` and `owner_update_listing`. */
export interface CreateListingInput {
  title: string;
  description?: string;
  price: number;
  propertyType: string;
  purpose: ListingPurpose;
  subCityId: string;
  isNegotiable: boolean;
  constructionStatus: ConstructionStatus;
  bedrooms: number;
  bathrooms: number;
  kitchens?: number;
  areaSqm?: number;
  isFurnished: boolean;
  hasParking: boolean;
  hasGenerator: boolean;
  hasWaterTank: boolean;
  hasElevator: boolean;
  hasSecurityGuard: boolean;
  hasBalconyTerrace: boolean;
  lat?: number;
  lng?: number;
  floorCount: number;
  woreda?: string;
  nearbySchools?: string[];
  nearbyHospitals?: string[];
  nearbyMarkets?: string[];
  /** Time-limited discounted price (ETB); requires `discountExpiresAt` when set. */
  discountPrice?: number;
  /** ISO timestamp the discount price stops applying. */
  discountExpiresAt?: string;
}

/** A boost pricing package (`get_boost_options`). */
export interface BoostPackage {
  id: string;
  label: string;
  durationDays: number;
  priceEtb: number;
}

/** A bank account to transfer boost payment to (`get_boost_options`). */
export interface BoostBank {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
}

export type BoostStatus = 'pending' | 'confirmed' | 'failed' | 'refunded';

/** One of the caller's boost requests (`get_my_boost_requests`). */
export interface BoostRequest {
  id: string;
  status: BoostStatus;
  amount: number;
  durationDays: number;
  bankName?: string;
  bankReference?: string;
  createdAt: string;
  expiresAt?: string;
  listingTitle: string;
  listingId: string;
  packageLabel?: string;
}

/** Broker standing for the current user (`get_broker_status`). */
export interface BrokerStatus {
  role: string | null;
  applicationStatus: 'pending' | 'approved' | 'rejected' | null;
}

/** Read-only broker dashboard (`get_broker_dashboard`). */
export interface BrokerDashboard {
  fullName: string;
  tier: string;
  subcityName: string;
  performanceRating: string;
  complianceFlag: boolean;
  activeListings: number;
  pendingListings: number;
  draftListings: number;
}
