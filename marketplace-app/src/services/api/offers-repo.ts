import { apiClient } from '@/lib/api';
import { resolveMediaUrl } from '@/lib/media-url';
import type {
  MyOffer,
  OfferCloseReason,
  OfferContact,
  OfferEvent,
  OfferInput,
  OfferState,
  OfferThread,
  OwnerOffer,
} from '@/types/offer';

/**
 * Customer offers / negotiation write- and read-path via the SECURITY DEFINER
 * RPCs in db/2026-10-03-offers.sql (scoped to auth.uid()), called through
 * `apiClient`. Rows carry the v2 `state` + `close_reason` (+ a derived `ghost`
 * flag); the legacy `status` string the same RPCs still return for installed old
 * builds is deliberately not read here. After every mutating RPC we hit
 * `POST /v1/offers/:id/notify` (`apps/api/src/routes/v1/offers.ts`) so the
 * counterparty gets an Expo push; the in-app notification row is already
 * written by the RPC, so this is best-effort and never blocks the action.
 */

/** RPC RAISE messages → friendly copy. Unknown messages fall through. */
const ERROR_MESSAGES: Record<string, string> = {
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
  counter_limit_reached: 'This negotiation has reached its counter-offer limit. Accept or decline to continue.',
  // Advisor-drafted offers: gone, already confirmed, or not yours all read the same on purpose.
  offer_draft_not_found: 'This draft is no longer available. It may already have been confirmed or withdrawn.',
  listing_not_available: 'This listing is no longer available, so the offer can’t be sent.',
  customer_not_registered: 'Create an account to send an offer.',
  not_a_customer: 'Create an account to continue.',
  requirement_not_active: 'This request is already closed.',
  requirement_not_found: 'This request no longer exists.',
  contact_required: 'Add a phone number so our team can reach you.',
  customer_name_required: 'Add your name in your profile so our team knows who to ask for, then try again.',
  showing_not_cancellable: 'This viewing has already started and can no longer be cancelled.',
  not_found: 'This item no longer exists.',
};

/**
 * Codes added by the workflow rewrite that a customer-side offer or showing call can hit.
 * (The executor / agreement / deal codes from the same change are raised only by partner-app
 * RPCs, so they have no copy here.) Exported so the test can pin the set.
 */
export const OFFER_ERROR_MESSAGES = ERROR_MESSAGES;

export function friendlyOfferError(err: unknown): string {
  const message =
    err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : '';
  return ERROR_MESSAGES[message] ?? 'Something went wrong. Please try again.';
}

/** Best-effort push to the counterparty (in-app row already committed by the RPC). */
async function notifyOffer(offerId: string): Promise<void> {
  try {
    await apiClient.request('POST', `/offers/${offerId}/notify`);
  } catch {
    /* push is best-effort — the in-app notification still lands */
  }
}

// ── Writes ───────────────────────────────────────────────────────────────────

/** Tenant submits a new offer; returns the new offer id. */
export async function submitOffer(input: OfferInput): Promise<string> {
  const { data, error } = await apiClient.call<string>('submit_offer', {
    p_listing_id: input.listingId,
    p_amount: input.amount,
    p_occupant_count: input.occupantCount,
    p_move_in_date: input.moveInDate,
    p_move_in_end: input.moveInEndDate ?? null,
    p_lease_duration_months: input.leaseDurationMonths ?? null,
    p_occupant_type: input.occupantType ?? null,
    p_has_pets: input.hasPets ?? false,
  });
  if (error) throw error;
  const offerId = data as string;
  void notifyOffer(offerId);
  return offerId;
}

/**
 * The customer confirms an offer their advisor drafted. Only now does it become `submitted`
 * and reach the owner — until then the property side has never seen it.
 */
export async function confirmOfferDraft(offerId: string): Promise<void> {
  const { error } = await apiClient.call('confirm_offer_draft', { p_offer_id: offerId });
  if (error) throw error;
  void notifyOffer(offerId);
}

/** Accept / decline / counter — by whichever party's turn it is. Returns the new state. */
export async function respondToOffer(
  offerId: string,
  action: 'accept' | 'decline' | 'counter',
  /** ETB counter amount as a decimal string (no-float rule); the server coerces it to numeric. */
  counterAmount?: string,
): Promise<OfferState> {
  const { data, error } = await apiClient.call<{ state: OfferState }>('respond_offer', {
    p_offer_id: offerId,
    p_action: action,
    p_counter_amount: counterAmount ?? null,
  });
  if (error) throw error;
  void notifyOffer(offerId);
  return (data as { state: OfferState }).state;
}

/** Customer withdraws a pending offer — or declines an advisor's draft (the same transition). */
export async function withdrawOffer(offerId: string): Promise<void> {
  const { error } = await apiClient.call('withdraw_offer', { p_offer_id: offerId });
  if (error) throw error;
  void notifyOffer(offerId);
}

/**
 * Report that an *accepted* arrangement fell through before the lease (tenant
 * changed their mind, owner reneged, or a no-show). Distinct from a decline — the
 * listing reopens for new offers. Either party may report it.
 */
export async function reportFallThrough(offerId: string): Promise<void> {
  const { error } = await apiClient.call('report_fall_through', { p_offer_id: offerId });
  if (error) throw error;
  void notifyOffer(offerId);
}

// ── Reads ────────────────────────────────────────────────────────────────────

/**
 * Offer lists are keyset-paginated (never offset): the cursor is the last row's
 * (updatedAt, id) pair and the next page is everything ordered strictly before it.
 * PAGE_SIZE mirrors the RPC default; a short page means we've reached the end.
 */
export const OFFERS_PAGE_SIZE = 20;

export interface OffersCursor {
  updatedAt: string;
  id: string;
}

export interface OffersPage<T> {
  items: T[];
  nextCursor: OffersCursor | null;
}

function nextCursor<T extends { id: string; updatedAt: string }>(items: T[]): OffersCursor | null {
  if (items.length < OFFERS_PAGE_SIZE) return null;
  const last = items[items.length - 1];
  return { updatedAt: last.updatedAt, id: last.id };
}

interface MyOfferRow {
  id: string;
  listing_id: string;
  current_amount: string;
  state: OfferState;
  close_reason: OfferCloseReason | null;
  ghost: boolean;
  last_actor_role: 'tenant' | 'owner';
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  updated_at: string;
  listing_title: string;
  listing_price: string;
  advisor_name: string | null;
  advisor_phone: string | null;
  requirement_id: string | null;
  cover_url: string | null;
}

export async function fetchMyOffers(cursor?: OffersCursor | null): Promise<OffersPage<MyOffer>> {
  const { data, error } = await apiClient.call<MyOfferRow[]>('get_my_offers', {
    p_limit: OFFERS_PAGE_SIZE,
    p_cursor_updated_at: cursor?.updatedAt ?? null,
    p_cursor_id: cursor?.id ?? null,
  });
  if (error) throw error;
  const items = (data ?? []).map((r) => ({
    id: r.id,
    listingId: r.listing_id,
    currentAmount: r.current_amount,
    state: r.state,
    closeReason: r.close_reason ?? null,
    ghost: !!r.ghost,
    lastActorRole: r.last_actor_role,
    occupantCount: r.occupant_count,
    moveInDate: r.move_in_date,
    moveInEndDate: r.move_in_end_date,
    updatedAt: r.updated_at,
    listingTitle: r.listing_title,
    listingPrice: r.listing_price,
    advisorName: r.advisor_name,
    advisorPhone: r.advisor_phone ?? null,
    requirementId: r.requirement_id ?? null,
    coverUrl: r.cover_url ? (resolveMediaUrl(r.cover_url) ?? undefined) : undefined,
  }));
  return { items, nextCursor: nextCursor(items) };
}

interface OwnerOfferRow {
  id: string;
  listing_id: string;
  current_amount: string;
  state: OfferState;
  close_reason: OfferCloseReason | null;
  ghost: boolean;
  last_actor_role: 'tenant' | 'owner';
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  updated_at: string;
  tenant_name: string;
  listing_title: string;
  listing_price: string;
}

export async function fetchOwnerOffers(cursor?: OffersCursor | null): Promise<OffersPage<OwnerOffer>> {
  const { data, error } = await apiClient.call<OwnerOfferRow[]>('owner_list_offers', {
    p_limit: OFFERS_PAGE_SIZE,
    p_cursor_updated_at: cursor?.updatedAt ?? null,
    p_cursor_id: cursor?.id ?? null,
  });
  if (error) throw error;
  const items = (data ?? []).map((r) => ({
    id: r.id,
    listingId: r.listing_id,
    currentAmount: r.current_amount,
    state: r.state,
    closeReason: r.close_reason ?? null,
    ghost: !!r.ghost,
    lastActorRole: r.last_actor_role,
    occupantCount: r.occupant_count,
    moveInDate: r.move_in_date,
    moveInEndDate: r.move_in_end_date,
    updatedAt: r.updated_at,
    tenantName: r.tenant_name,
    listingTitle: r.listing_title,
    listingPrice: r.listing_price,
  }));
  return { items, nextCursor: nextCursor(items) };
}

interface OfferEventRow {
  id: string;
  actor_role: 'tenant' | 'owner';
  type: OfferEvent['type'];
  amount: string | null;
  created_at: string;
}

interface OfferThreadRow {
  id: string;
  listing_id: string;
  listing_title: string;
  listing_price: string;
  is_high_value: boolean;
  tenant_id: string;
  tenant_name: string;
  owner_id: string;
  advisor_name: string | null;
  advisor_phone: string | null;
  requirement_id: string | null;
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  lease_duration_months: number | null;
  occupant_type: OfferThread['occupantType'];
  has_pets: boolean;
  initial_amount: string;
  current_amount: string;
  state: OfferState;
  close_reason: OfferCloseReason | null;
  ghost: boolean;
  last_actor_role: 'tenant' | 'owner';
  viewer_role: 'tenant' | 'owner';
  events: OfferEventRow[];
}

export async function fetchOfferThread(offerId: string): Promise<OfferThread> {
  const { data, error } = await apiClient.call<OfferThreadRow>('get_offer_thread', { p_offer_id: offerId });
  if (error) throw error;
  const r = data as OfferThreadRow;
  return {
    id: r.id,
    listingId: r.listing_id,
    listingTitle: r.listing_title,
    listingPrice: r.listing_price,
    isHighValue: !!r.is_high_value,
    tenantId: r.tenant_id,
    tenantName: r.tenant_name,
    ownerId: r.owner_id,
    advisorName: r.advisor_name,
    advisorPhone: r.advisor_phone ?? null,
    requirementId: r.requirement_id ?? null,
    occupantCount: r.occupant_count,
    moveInDate: r.move_in_date,
    moveInEndDate: r.move_in_end_date,
    leaseDurationMonths: r.lease_duration_months,
    occupantType: r.occupant_type,
    hasPets: !!r.has_pets,
    initialAmount: r.initial_amount,
    currentAmount: r.current_amount,
    state: r.state,
    closeReason: r.close_reason ?? null,
    ghost: !!r.ghost,
    lastActorRole: r.last_actor_role,
    viewerRole: r.viewer_role,
    events: (r.events ?? []).map((e) => ({
      id: e.id,
      actorRole: e.actor_role,
      type: e.type,
      amount: e.amount,
      createdAt: e.created_at,
    })),
  };
}

/** Post-acceptance contact routing (direct phone vs. managed call center). */
export async function fetchOfferContact(offerId: string): Promise<OfferContact> {
  const { data, error } = await apiClient.call<
    { mode: 'call_center'; advisor_name: string | null } | { mode: 'direct'; name: string; phone: string }
  >('get_offer_contact', { p_offer_id: offerId });
  if (error) throw error;
  const r = data as
    | { mode: 'call_center'; advisor_name: string | null }
    | { mode: 'direct'; name: string; phone: string };
  return r.mode === 'call_center' ? { mode: 'call_center', advisorName: r.advisor_name } : r;
}
