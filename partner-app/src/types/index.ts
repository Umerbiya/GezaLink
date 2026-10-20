export type BrokerTier = 'standard' | 'verified' | 'premium';

export interface ListingVideo {
  id: string;
  storage_url: string;
  status: 'pending' | 'ready' | 'failed';
}

export type ConstructionStatus = 'off_plan' | 'under_construction' | 'ready_to_move';

export type ApplicationStatus = 'none' | 'pending' | 'approved' | 'rejected';

/** Resolved by get_broker_context — the app's central identity/gating object. */
export interface BrokerContext {
  profile_id: string;
  full_name: string;
  phone: string;
  email: string | null;
  avatar_url: string | null;
  role: string;
  tier: BrokerTier | null;
  subcity_id: string | null;
  subcity_name: string | null;
  is_active: boolean;
  is_blocked: boolean; // restricted from new showing assignments by City Admin
  member_since: string | null;
  identity_status: string | null;
  license_status: string | null;
  application_status: ApplicationStatus;
  application_reason: string | null;
  application_reference: string | null;
}

export interface DashboardStats {
  total_deals: number;
  total_received: number;
  pending_payment: number;
  deals_pending: number;
  deals_active: number;
  deals_paid: number;
  listings_active: number;
  listings_pending: number;
  listings_rejected: number;
  recent_activity: ActivityItem[];
}

export interface ActivityItem {
  id: string;
  title: string;
  body: string | null;
  created_at: string;
}

export type ListingStatus =
  | 'draft'
  | 'active'
  | 'pending_verification'
  | 'rejected' // synthesized by the API (draft + rejection_reason)
  | 'rented'
  | 'sold'
  | 'expired'
  | 'closed'
  | 'reserved' // single-unit listing with an accepted offer, locked pending lease
  | 'unavailable'
  | 'sold_outside_platform'
  | 'rented_outside_platform'
  | 'temporarily_closed';

export interface BrokerListing {
  id: string;
  title: string;
  description: string | null;
  price: number;
  purpose: 'rent' | 'sale';
  property_type: string;
  status: ListingStatus;
  subcity_id: string | null;
  subcity_name: string | null;
  woreda: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  kitchens: number | null;
  area_sqm: number | null;
  floor_count: number | null;
  nearby_schools: string[] | null;
  nearby_hospitals: string[] | null;
  nearby_markets: string[] | null;
  amenities: string[];
  cover_url: string | null;
  images: string[];
  video: ListingVideo | null;
  open_offers: number;
  rejection_reason: string | null;
  suspended: boolean;
  is_negotiable: boolean;
  is_high_value?: boolean;
  construction_status: ConstructionStatus;
  /** Time-limited discounted price (ETB), if a deal is active/scheduled. */
  deal_price: number | null;
  /** ISO timestamp the deal price stops applying. */
  deal_expires_at: string | null;
  /** Featured-placement boost (bank-transfer purchase, admin-approved). */
  is_boosted: boolean;
  boosted_at: string | null;
  /** ISO timestamp the current confirmed boost stops applying, if any. */
  boost_expires_at?: string | null;
  /** A boost request is awaiting admin approval. */
  boost_pending: boolean;
  /** Deprioritized in search by the 30-day renewal cron (see lib/renewal.ts). */
  is_demoted: boolean;
  /** Public listing expiration timestamp (typically activated_at + 30 days). */
  expires_at: string | null;
  last_renewed_at: string | null;
  activated_at: string | null;
  created_at: string;
}

/** Boost package a broker can purchase (get_boost_options RPC). */
export interface BoostPackage {
  id: string;
  label: string;
  durationDays: number;
  priceEtb: number;
}

/** Bank account a boost payment is transferred into (get_boost_options RPC). */
export interface BoostBank {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
}

export type BoostRequestStatus = 'pending' | 'confirmed' | 'failed' | 'refunded';

/** A broker's own boost request history (get_my_boost_requests RPC). */
export interface BoostRequest {
  id: string;
  status: BoostRequestStatus;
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

export interface ListingFormValues {
  title: string;
  property_type: string;
  purpose: 'rent' | 'sale';
  price: string;
  is_negotiable: boolean;
  subcity_id: string;
  woreda: string;
  description: string;
  bedrooms: string;
  bathrooms: string;
  kitchens: string;
  area_sqm: string;
  floor: string;
  // Comma-separated facility names, e.g. "ABC Academy, DEF School".
  nearby_schools: string;
  nearby_hospitals: string;
  nearby_markets: string;
  amenities: string[];
  images: string[]; // storage object keys / urls
  construction_status: ConstructionStatus;
  lat: number | null;
  lng: number | null;
  deal_price: string;
  /** Set once the broker picks a duration preset for a NEW deal (days). */
  deal_duration_days: number | null;
  /** Populated in edit mode when the listing already has an active/scheduled deal. */
  deal_expires_at: string | null;
}

// 'correction' / 'abandoned' arrived with P3.1: finance sent the deal back, or it was ended.
export type DealBucket = 'pending' | 'active' | 'paid' | 'correction' | 'abandoned';
export type DealFilterBucket = 'all' | DealBucket;
export type CommissionStatus = 'pending' | 'approved' | 'payment_submitted' | 'rejected' | 'settled';

export interface BrokerDeal {
  payout_id: string | null;
  transaction_id: string;
  listing_id: string;
  listing_title: string;
  closing_price: number;
  /** The broker's own payout share. NULL until City Finance verifies the deal and
   *  the payout_request is created (A2) — render the pending state, not "ETB 0". */
  commission_amount: number | null;
  total_commission: number | null;
  contract_type: 'rental' | 'sale' | null;
  payment_channel: string | null;
  payment_reference: string | null;
  payment_date: string | null;
  invoice_number: string | null;
  invoice_status: string | null;
  verification_status: string;
  commission_status: CommissionStatus | null;
  buyer_name: string | null;
  buyer_phone: string | null;
  seller_name: string | null;
  seller_phone: string | null;
  bucket: DealBucket;
  closed_at: string | null;
  /** Why finance sent the deal back (bucket 'correction'). */
  correction_reason?: string | null;
  /** Why the deal was abandoned (bucket 'abandoned'). */
  abandon_reason?: string | null;
}

/** The fields a closer may change when resubmitting; blank keeps the current value. */
export interface DealResubmitValues {
  closing_price: string;
  payment_reference: string;
  remarks: string;
}

export interface DealClosureValues {
  closing_price: string;
  contract_type: 'rental' | 'sale';
  buyer_name: string;
  buyer_phone: string;
  seller_name: string;
  seller_phone: string;
  payment_channel: 'bank_transfer' | 'telebirr' | 'chapa' | 'cash' | 'wallet';
  /** The specific company bank/wallet account confirmed with the buyer/seller. */
  payment_account_id: string | null;
  payment_reference: string;
  documents: string[];
  remarks: string;
  /** Serial from the physical signed paper (§9, Phase 2). Required to close. */
  agreement_code: string;
}

/** Active company bank/wallet account shown at Deal Closure (list_deal_payment_accounts RPC). */
export interface PaymentAccountRow {
  id: string;
  kind: 'bank' | 'wallet';
  provider_name: string;
  account_name: string;
  account_number: string;
}

/** Live commission total for a not-yet-closed deal (get_deal_commission_preview RPC). */
export interface CommissionPreview {
  /** ETB decimal string — the RPC returns it as ::text so no cent is lost (audit B1). */
  total_commission: string;
  /** A rate, not money. */
  total_commission_pct: number;
}

export type SlotType =
  | 'available'
  | 'showing_scheduled'
  | 'personal_time'
  | 'company_activity'
  | 'completed';

export interface CalendarSlot {
  id: string | null; // null for synthesized "available" slots
  slot_index: number; // 1..4
  slot_type: SlotType;
  start_at: string;
  end_at: string;
  note: string | null;
  showing_request_id: string | null;
  /** Showing status / outcome (`requested`, `confirmed`, `in_progress`, `completed`, `cancelled`, `no_show`). */
  showing_status: string | null;
  showing_outcome: string | null;
  listing_id: string | null;
  property_title: string | null;
  /** The customer's first name. */
  tenant_name: string | null;
  /** Null until the customer has verified the showing code (anti-leakage). */
  tenant_phone: string | null;
}

export interface CityOption {
  id: string;
  name: string;
}

export interface SubCityOption {
  id: string;
  name: string;
  city_id: string;
  city_name: string | null;
}

export type ShowingOutcome =
  | 'interested'
  | 'not_interested'
  | 'needs_follow_up'
  | 'owner_cancelled'
  | 'tenant_did_not_attend';

export interface AppNotification {
  id: string;
  title: string;
  body: string | null;
  deep_link: string | null;
  is_read: boolean;
  created_at: string;
}

export interface NotificationPrefs {
  push_enabled: boolean;
  listings: boolean;
  deals: boolean;
  showings: boolean;
  account: boolean;
}

// ── Offers / negotiation ─────────────────────────────────────────────────────
// The broker is the property side of an offer on their listings (the server resolves it as
// coalesce(local_broker_id, owner_id) and the broker acts under the 'property' OfferActorRole).
// The server speaks the v2 vocabulary: `state` + `close_reason`, with "ghost" a derived flag
// (`ghost_at`), not a state. The legacy `status` string is never read here.

export type OfferState =
  | 'draft'
  | 'submitted'
  | 'countered'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'expired'
  | 'fell_through';

/** Why an offer reached a terminal state (`offers.close_reason`); null while open or accepted. */
export type OfferCloseReason =
  | 'rejected_by_property'
  | 'rejected_by_customer'
  | 'competing_offer_won'
  | 'listing_unavailable'
  | 'requirement_closed'
  | 'customer_withdrew'
  | 'ghost_exit'
  | 'ttl_elapsed';

export type OfferActorRole = 'customer' | 'property';

export type OfferEventType =
  | 'offer'
  | 'counter'
  | 'accept'
  | 'decline'
  | 'withdraw'
  | 'auto_decline'
  | 'fell_through';

export type OccupantType = 'family' | 'individual' | 'company' | 'students' | 'other';

/** Row in the broker's offers list (across every listing they manage). Money is a decimal string. */
export interface OwnerOffer {
  id: string;
  listingId: string;
  currentAmount: string;
  state: OfferState;
  closeReason: OfferCloseReason | null;
  /** The other side has gone quiet and GezaLink is following up (`ghost_at` is set). */
  ghost: boolean;
  lastActorRole: OfferActorRole;
  occupantCount: number;
  moveInDate: string;
  moveInEndDate: string | null;
  updatedAt: string;
  /** Set when another offer on this single-unit listing won the Tier-2 hard
   *  reserve (a tenant signed first). A backup offer is still `accepted` but its
   *  SLA is suspended — it must never render as a plain live "Accepted" (B3/A10). */
  backupQueuedAt: string | null;
  tenantName: string;
  /** The customer's current advisor, for coordination. The broker never becomes the advisor. */
  advisorName: string | null;
  advisorPhone: string | null;
  listingTitle: string;
  listingPrice: string;
}

export interface OfferEvent {
  id: string;
  actorRole: OfferActorRole;
  type: OfferEventType;
  /** ETB decimal string; null for non-price events (accept/decline/…). */
  amount: string | null;
  createdAt: string;
}

/** Full negotiation thread (header + event history), party-scoped. */
export interface OfferThread {
  id: string;
  listingId: string;
  listingTitle: string;
  listingPrice: string;
  isHighValue: boolean;
  tenantId: string;
  tenantName: string;
  ownerId: string;
  advisorName: string | null;
  advisorPhone: string | null;
  requirementId: string | null;
  occupantCount: number;
  moveInDate: string;
  moveInEndDate: string | null;
  leaseDurationMonths: number | null;
  occupantType: OccupantType | null;
  hasPets: boolean;
  initialAmount: string;
  currentAmount: string;
  state: OfferState;
  closeReason: OfferCloseReason | null;
  ghost: boolean;
  lastActorRole: OfferActorRole;
  /** See OwnerOffer.backupQueuedAt — another tenant currently holds the reserve. */
  backupQueuedAt: string | null;
  /** Which side the signed-in viewer is on. For a broker this is always 'property'. */
  viewerRole: OfferActorRole;
  events: OfferEvent[];
}

/** Post-acceptance contact routing. */
export type OfferContact =
  | { mode: 'call_center'; advisorName: string | null }
  | { mode: 'direct'; name: string; phone: string };

/**
 * Filter tabs on the broker's Offers list, ordered by where an offer sits in the
 * negotiation lifecycle (mirrors the Deals tab's All/Pending/Active/Paid shape). The
 * state → bucket mapping lives in `lib/offer-state.ts`.
 */
export type OfferBucket = 'pending' | 'accepted' | 'declined';
export type OfferFilterBucket = 'all' | OfferBucket;
