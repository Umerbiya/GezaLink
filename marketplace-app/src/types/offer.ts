// Customer offers / negotiation ("Send Offer"). Mirrors the `offers` / `offer_events`
// tables and the v2 RPCs in db/2026-10-03-offers.sql.

/**
 * The offer lifecycle (`offers.status_v2`). Whose turn it is follows from the state alone:
 * `submitted` waits on the property side, `countered` waits on the customer. `draft` is an
 * offer the customer's advisor prepared that the customer has not confirmed yet — the
 * property side never sees one.
 */
export type OfferState =
  | 'draft'
  | 'submitted'
  | 'countered'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  // An open offer aged out with no response (offer-expiry cron) — distinct from
  // `rejected`/`withdrawn`: the clock ran out, no terms were rejected.
  | 'expired'
  // Accepted arrangement collapsed before lease (customer withdrew after showing,
  // owner reneged, or no-show) — distinct from `rejected`, reopens the listing.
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

/** Payload the tenant submits from the offer sheet. */
export interface OfferInput {
  listingId: string;
  /** ETB amount as a decimal string — money never round-trips through JS `number`. */
  amount: string;
  occupantCount: number;
  /** Earliest acceptable move-in date, ISO YYYY-MM-DD. */
  moveInDate: string;
  /** Latest acceptable move-in date (window end), ISO YYYY-MM-DD. */
  moveInEndDate?: string | null;
  leaseDurationMonths?: number | null;
  occupantType?: OccupantType | null;
  hasPets?: boolean;
}

/** Row in the tenant's "My offers" list. Money fields are decimal strings (no-float rule). */
export interface MyOffer {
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
  listingTitle: string;
  listingPrice: string;
  coverUrl?: string;
  /** The requirement's current advisor; null until one is assigned. */
  advisorName: string | null;
  advisorPhone: string | null;
  requirementId: string | null;
}

/** Row in the owner/broker offers list (across all their listings). Money fields are decimal strings. */
export interface OwnerOffer {
  id: string;
  listingId: string;
  currentAmount: string;
  state: OfferState;
  closeReason: OfferCloseReason | null;
  ghost: boolean;
  lastActorRole: OfferActorRole;
  occupantCount: number;
  moveInDate: string;
  moveInEndDate: string | null;
  updatedAt: string;
  tenantName: string;
  listingTitle: string;
  listingPrice: string;
}

export interface OfferEvent {
  id: string;
  actorRole: OfferActorRole;
  type: OfferEventType;
  /** ETB amount as a decimal string; null for non-price events (accept/decline/…). */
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
  /** The requirement's current advisor; null until one is assigned. */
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
  /** Which side the signed-in viewer is on. */
  viewerRole: OfferActorRole;
  events: OfferEvent[];
}

/** Post-acceptance contact routing. */
export type OfferContact =
  | { mode: 'call_center'; advisorName: string | null }
  | { mode: 'direct'; name: string; phone: string };
