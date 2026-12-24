export type PropertyType = 'House' | 'Apartment' | 'Condo' | 'Land' | 'Commercial';

export type BrokerTier = 'standard' | 'verified' | 'premium';

/** Construction / readiness state (mirrors the backend PropertyStatus enum). */
export type PropertyStatus = 'under_construction' | 'complete' | 'fully_furnished';

/** Readiness state captured on the listing form (`listings.construction_status`). */
export type ConstructionStatus = 'off_plan' | 'under_construction' | 'ready_to_move';

export interface ListingAgent {
  name: string;
  role: 'Broker' | 'Owner' | 'SubCity Office';
  tier?: BrokerTier;
  /** Local phone, e.g. "0911223344". */
  phone: string;
  /** Phone used to build a wa.me link; falls back to `phone`. */
  whatsapp?: string;
  /** Telegram username without the leading @. */
  telegram?: string;
}

export interface Property {
  id: string;
  /** `GZ-YYYY-NNNNNN`, what a customer quotes. Optional only for rows cached before the server sent it. */
  referenceNumber?: string;
  title: string;
  /** Amount in ETB. Interpreted per `priceUnit`. */
  price: number;
  priceUnit: 'month' | 'sale';
  type: PropertyType;
  beds: number;
  baths: number;
  /** Number of kitchens. */
  kitchens?: number;
  /** Floor / plot area in square meters. */
  areaSqm: number;
  subcity: string;
  city: string;
  /** Remote cover image URL (rendered via expo-image). */
  coverImage: string;
  /** Additional gallery images. Detail view falls back to `[coverImage]`. */
  images?: string[];
  /** Remote URL of the listing's single video, if the owner/broker uploaded one. */
  video?: string;
  description?: string;
  amenities?: string[];
  listedBy?: ListingAgent;
  /** Trust badges the lister holds (D17): `verified_agency`, `verified_owner`. Derived in the database, never stored. */
  trustBadges?: string[];
  /** The listing's own badges: `under_offer`, `price_reduced`, `premium`, `featured`. */
  listingBadges?: string[];
  /** A Featured boost is running (S4.5): `listingBadges` has `featured`. */
  boosted?: boolean;
  /** First publish; a Refresh never moves it. The "Newest" sort orders by it. */
  publishedAt?: string;
  /** WGS84 coordinates for map rendering (project.md §5). */
  lat?: number;
  lng?: number;
  /** Pushed to the bottom of results by the 30-day demotion cron (project.md §5.3). */
  isDemoted?: boolean;
  /** Construction / readiness state, surfaced on the listing card. */
  propertyStatus?: PropertyStatus;
  /** Readiness state chosen on the listing form (move-in ready / under construction / off plan). */
  constructionStatus?: ConstructionStatus;
  /** Floor the unit sits on: negative = basement (B1/B2), 0 = ground (G), 1..n above. */
  floor?: number;
  /** Woreda (administrative sub-division within the subcity). */
  woreda?: string;
  /** Names of nearby schools / hospitals / markets (neighborhood context). */
  nearbySchools?: string[];
  nearbyHospitals?: string[];
  nearbyMarkets?: string[];
  /** Whether the asking price is open to negotiation. */
  isNegotiable?: boolean;
  /**
   * Time-limited discounted price (ETB), if the owner set an active discount. Always
   * paired with `discountExpiresAt`. Never trust this alone as "active" — a cached
   * fetch can be stale; compare `discountExpiresAt` against `Date.now()` (see
   * `isDiscountActive()` in services/listings.ts).
   */
  discountPrice?: number;
  /** ISO timestamp the discount price stops applying. */
  discountExpiresAt?: string;
  /**
   * ISO timestamp of the 30/60-day renewal clock (falls back to `created_at`
   * server-side — see listings-repo.ts). Drives the tenant-facing "Listed …"
   * freshness label. Never derive a "posted"/creation date from this; the raw
   * `created_at` is intentionally not exposed on this type.
   */
  lastRenewedAt: string;
  /**
   * MAP LEAKAGE GUARD. When true, `lat`/`lng` are the exact pin and a precise
   * marker may be rendered. When false (default), the backend has already
   * replaced the coordinates with an obfuscated center — render only a
   * generalized-area circle, never a pin.
   */
  showMap?: boolean;
}
