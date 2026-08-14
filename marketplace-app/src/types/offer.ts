// Tenant offers / negotiation ("Send Offer"). Mirrors the Supabase `offers` /
// `offer_events` tables and the RPCs in db/2026-08-01-offers.sql.

export type OfferStatus =
  | 'awaiting_owner'
  | 'awaiting_tenant'
  | 'accepted'
  | 'declined'
  | 'withdrawn'
  | 'auto_declined'
  // Accepted arrangement collapsed before lease (tenant withdrew after showing,
  // owner reneged, or no-show) — distinct from `declined`, reopens the listing.
  | 'fell_through'
  // An `awaiting_*` offer aged out with no response (offer-expiry TTL cron) —
  // distinct from `declined`/`withdrawn`: the clock ran out, no terms were rejected.
  | 'expired';

export type OfferActorRole = 'tenant' | 'owner';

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
  status: OfferStatus;
  lastActorRole: OfferActorRole;
  occupantCount: number;
  moveInDate: string;
  moveInEndDate: string | null;
  updatedAt: string;
  listingTitle: string;
  listingPrice: string;
  coverUrl?: string;
  /** Assigned GezaLink advisor (managed listings only); null when owner-direct. */
  advisorName: string | null;
}

/** Row in the owner/broker offers list (across all their listings). Money fields are decimal strings. */
export interface OwnerOffer {
  id: string;
  listingId: string;
  currentAmount: string;
  status: OfferStatus;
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
  /** Assigned GezaLink advisor (managed listings only); null when owner-direct. */
  advisorName: string | null;
  occupantCount: number;
  moveInDate: string;
  moveInEndDate: string | null;
  leaseDurationMonths: number | null;
  occupantType: OccupantType | null;
  hasPets: boolean;
  initialAmount: string;
  currentAmount: string;
  status: OfferStatus;
  lastActorRole: OfferActorRole;
  /** Which side the signed-in viewer is on. */
  viewerRole: OfferActorRole;
  events: OfferEvent[];
}

/** Post-acceptance contact routing. */
export type OfferContact =
  | { mode: 'call_center'; advisorName: string | null }
  | { mode: 'direct'; name: string; phone: string };

/** A terminal offer no longer accepts actions. */
export function isOfferClosed(status: OfferStatus): boolean {
  return (
    status === 'accepted' ||
    status === 'declined' ||
    status === 'withdrawn' ||
    status === 'auto_declined' ||
    status === 'fell_through' ||
    status === 'expired'
  );
}
