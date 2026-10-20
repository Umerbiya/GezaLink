import { z } from 'zod';

/**
 * Pure, client-safe core for the tenant offers layer: shared types, the friendly
 * error map, input validation, and terminal-state helpers. Intentionally free of
 * `server-only` / `next/headers` (like media-url.ts) so it is unit-testable and
 * importable from client components; the server actions live in `offers.ts`.
 *
 * Types mirror `marketplace-app/src/types/offer.ts` — the two codebases can't
 * share code, so keep these in sync with the mobile source of truth.
 */

/** The offer lifecycle (`offers.status`; the RPCs call it `state`). Ghost is a flag, not a state. */
export type OfferState =
  | 'draft'
  | 'submitted'
  | 'countered'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'expired'
  | 'fell_through';

/** Why a closed offer closed (`offers.close_reason`); null while it is live. */
export type OfferCloseReason =
  | 'rejected_by_property'
  | 'rejected_by_customer'
  | 'competing_offer_won'
  | 'listing_unavailable'
  | 'requirement_closed'
  | 'customer_withdrew'
  | 'ghost_exit'
  | 'ttl_elapsed';

/** The customer's advisor, as the offer reads carry them. */
export interface AdvisorCard {
  name: string;
  phone: string | null;
}

/** Who acted on an offer: the stored OfferActorRole values the RPCs now emit (P1.5). */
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

export interface OfferInput {
  listingId: string;
  /** ETB amount as a decimal string — money never round-trips through JS `number`. */
  amount: string;
  occupantCount: number;
  /** Earliest acceptable move-in date, ISO YYYY-MM-DD. */
  moveInDate: string;
  moveInEndDate?: string | null;
  leaseDurationMonths?: number | null;
  occupantType?: OccupantType | null;
  hasPets?: boolean;
}

export interface MyOffer {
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
  listingTitle: string;
  listingPrice: string;
  coverUrl: string | null;
  advisorName: string | null;
  requirementId: string | null;
}

export interface OfferEvent {
  id: string;
  actorRole: OfferActorRole;
  type: OfferEventType;
  amount: string | null;
  createdAt: string;
}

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
  viewerRole: OfferActorRole;
  events: OfferEvent[];
}

export type OfferContact =
  | { mode: 'call_center'; advisorName: string | null }
  | { mode: 'direct'; name: string; phone: string };

/**
 * Result envelope for offer actions. `error` is user-ready copy; `code` is the
 * raw RPC message so a caller can branch on a specific failure (e.g. reopen the
 * sheet on `counter_limit_reached`).
 */
export interface OfferResult<T> {
  data?: T;
  error?: string;
  code?: string;
}

export interface OffersCursor {
  updatedAt: string;
  id: string;
}
export interface OffersPage {
  items: MyOffer[];
  nextCursor: OffersCursor | null;
}

export const OFFERS_PAGE_SIZE = 20;

/** A closed offer no longer accepts actions (accepted is settled: the next step is the agreement). */
export function isOfferClosed(state: OfferState): boolean {
  return state !== 'draft' && state !== 'submitted' && state !== 'countered';
}

/** An advisor-prepared offer the customer has not yet confirmed. */
export function isOfferDraft(offer: { state: OfferState | null }): boolean {
  return offer.state === 'draft';
}

/**
 * Whose move it is. `submitted` is the property side's, `countered` the customer's, a draft
 * the customer's to confirm.
 */
export function offerTurn(offer: { state: OfferState | null }): OfferActorRole | null {
  switch (offer.state) {
    case 'draft':
    case 'countered':
      return 'customer';
    case 'submitted':
      return 'property';
    default:
      return null;
  }
}

// ── Friendly error map (ported from mobile `offers-repo.ts:23-44`) ────────────

export const OFFER_ERROR_MESSAGES: Record<string, string> = {
  unauthenticated: 'Please sign in to continue.',
  listing_not_found: 'This listing is no longer available.',
  own_listing: 'You cannot send an offer on your own listing.',
  invalid_amount: 'Enter a valid offer amount.',
  offer_too_low: 'That offer is too low for this listing. Try raising it.',
  invalid_occupants: 'Enter how many people will live here.',
  invalid_move_in_date: 'Pick a move-in date that is not in the past.',
  offer_exists: 'You already have an active offer on this listing.',
  offer_not_found: 'This offer no longer exists.',
  forbidden: 'You are not part of this negotiation.',
  offer_closed: 'This negotiation is already closed.',
  not_your_turn: "It's the other party's turn to respond.",
  not_accepted: 'This can only be done on an accepted offer.',
  offer_draft_not_found: 'This offer is no longer waiting for your confirmation.',
  listing_not_available: 'This listing is no longer available, so the offer cannot be sent.',
  requirement_not_found: 'We could not find that request.',
  requirement_not_active: 'This request is already closed.',
  counter_limit_reached:
    'This negotiation has reached its counter-offer limit. Accept or decline to continue.',
};

/** Map a raw RPC RAISE message (or Supabase error) to user-ready copy. */
export function friendlyOfferError(code: string | undefined | null): string {
  return OFFER_ERROR_MESSAGES[code ?? ''] ?? 'Something went wrong. Please try again.';
}

// ── Input validation ──────────────────────────────────────────────────────────

/** Decimal-string money guard: digits with an optional fractional part, no sign. */
export const isDecimalAmount = (v: string): boolean => /^\d+(\.\d+)?$/.test(v);

export const offerInputSchema = z.object({
  listingId: z.string().uuid(),
  amount: z.string().refine(isDecimalAmount, 'invalid_amount'),
  occupantCount: z.number().int().positive(),
  moveInDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  moveInEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  leaseDurationMonths: z.number().int().positive().nullish(),
  occupantType: z.enum(['family', 'individual', 'company', 'students', 'other']).nullish(),
  hasPets: z.boolean().optional(),
});
