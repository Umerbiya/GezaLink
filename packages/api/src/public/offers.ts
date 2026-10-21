'use server';

import { z } from 'zod';
import { getServerSession } from '../auth';
import { callRpc } from '../rpc';
import { notifyOfferParties } from '../notify-offer';
import { resolveMediaUrl } from '../media-url';
import { logger } from '../logger';
import {
  OFFERS_PAGE_SIZE,
  OFFER_ERROR_MESSAGES,
  friendlyOfferError,
  isDecimalAmount,
  offerInputSchema,
  type MyOffer,
  type OccupantType,
  type OfferActorRole,
  type OfferCloseReason,
  type OfferContact,
  type OfferEventType,
  type OfferInput,
  type OfferResult,
  type OfferState,
  type OfferThread,
  type OffersCursor,
  type OffersPage,
} from './offers-core';
import * as Sentry from '@sentry/nextjs';
import { getErrorName } from '../errors';

/**
 * Tenant offers / negotiation ("Send Offer") — WEB data layer (plan W50).
 *
 * Parity path A: these actions call the exact same SECURITY DEFINER RPCs the
 * mobile app uses (`marketplace-app/db/2026-08-01-offers.sql` et al.), through a
 * request-scoped Supabase client bound to the tenant's session cookie so
 * `auth.uid()` resolves inside the function. This guarantees behavioral parity
 * (min-offer 0.5×, single-unit auto-decline, turn enforcement, counter cap,
 * terminal-state guards) without re-implementing that logic in Prisma.
 *
 * After each mutating RPC we best-effort call `notifyOfferParties` for the
 * counterparty's push; the in-app notification row is already written by the
 * RPC, so push failing never blocks the action (mobile `offers-repo.ts` still
 * invokes the Supabase Edge Function directly until Phase 8 moves its transport).
 *
 * Pure/client-safe helpers and shared types live in `offers-core.ts` — a
 * `'use server'` module may only export async functions.
 */

function rpcError(error: { message?: string } | null): OfferResult<never> {
  const code = error?.message ?? '';
  return { error: friendlyOfferError(code), code };
}

/**
 * Best-effort counterparty push (in-app row already committed by the RPC).
 *
 * Phase 6: this used to invoke a Supabase Edge Function server-to-server
 * (`getSupabaseAdmin().functions.invoke('notify-offer', …)`, kept working
 * unchanged since Phase 2). `notifyOfferParties` is the same logic ported to
 * Prisma — no HTTP hop, no Supabase dependency for this call site.
 */
async function notifyOffer(offerId: string): Promise<void> {
  try {
    await notifyOfferParties(offerId);
  } catch {
    /* push is best-effort — the in-app notification still lands */
  }
}

// ── Writes ────────────────────────────────────────────────────────────────────

/** Tenant submits a new offer; returns the new offer id. */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function submitOffer(input: OfferInput): Promise<OfferResult<{ offerId: string }>> {
  return Sentry.startSpan({ name: 'submitOffer', op: 'function' }, async () => {
    const parsed = offerInputSchema.safeParse(input);
    if (!parsed.success) return { error: OFFER_ERROR_MESSAGES.invalid_amount, code: 'invalid_amount' };

    const { data: { user } } = await getServerSession();
    if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

    // Positional, in the function's declared parameter order — which is NOT the
    // order the old named-args object used. `submit_offer(p_listing_id, p_amount,
    // p_occupant_count, p_move_in_date, p_lease_duration_months, p_occupant_type,
    // p_has_pets, p_move_in_end)`: note `p_move_in_end` is LAST, not fifth.
    const { data, error } = await callRpc<string>('submit_offer', [
      { value: parsed.data.listingId, cast: 'uuid' },
      { value: parsed.data.amount, cast: 'numeric' },
      parsed.data.occupantCount,
      { value: parsed.data.moveInDate, cast: 'date' },
      parsed.data.leaseDurationMonths ?? null,
      parsed.data.occupantType ?? null,
      parsed.data.hasPets ?? false,
      { value: parsed.data.moveInEndDate ?? null, cast: 'date' },
    ]);
    if (error) return rpcError(error);

    const offerId = data as string;
    void notifyOffer(offerId);
    logger.info({ action: 'submitOffer', success: true });
    return { data: { offerId } };
  });
}

/** Accept / decline / counter — by whichever party's turn it is. Returns the new state. */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function respondToOffer(
  offerId: string,
  action: 'accept' | 'decline' | 'counter',
  /** ETB counter amount as a decimal string (no-float rule); required for 'counter'. */
  counterAmount?: string,
): Promise<OfferResult<{ state: OfferState }>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  if (action === 'counter' && (!counterAmount || !isDecimalAmount(counterAmount))) {
    return { error: OFFER_ERROR_MESSAGES.invalid_amount, code: 'invalid_amount' };
  }

  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const { data, error } = await callRpc<{ state: OfferState }>('respond_offer', [
    { value: offerId, cast: 'uuid' },
    action,
    { value: counterAmount ?? null, cast: 'numeric' },
  ]);
  if (error) return rpcError(error);

  void notifyOffer(offerId);
  return { data: { state: (data as { state: OfferState }).state } };
}

/** Tenant withdraws a still-pending offer. */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function withdrawOffer(offerId: string): Promise<OfferResult<true>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const { error } = await callRpc<null>('withdraw_offer', [{ value: offerId, cast: 'uuid' }]);
  if (error) return rpcError(error);

  void notifyOffer(offerId);
  return { data: true };
}

/**
 * Confirm an advisor-prepared draft: it becomes a submitted offer, the property
 * side is told, and the advisor is told it was confirmed. `offer_draft_not_found`
 * covers somebody else's draft, a missing one and one that is no longer a draft —
 * deliberately one answer, so nothing leaks about an offer that is not yours.
 */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function confirmOfferDraft(offerId: string): Promise<OfferResult<true>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_draft_not_found, code: 'offer_draft_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const { error } = await callRpc<unknown>('confirm_offer_draft', [{ value: offerId, cast: 'uuid' }]);
  if (error) return rpcError(error);

  void notifyOffer(offerId);
  logger.info({ action: 'confirmOfferDraft', success: true });
  return { data: true };
}

/**
 * Decline an advisor-prepared draft. There is no separate "decline draft" function:
 * `withdraw_offer` accepts a draft and closes it `customer_withdrew`, and — since
 * the property side never saw a draft — notifies only the advisor.
 */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function declineOfferDraft(offerId: string): Promise<OfferResult<true>> {
  return withdrawOffer(offerId);
}

/**
 * Report that an *accepted* arrangement fell through before the lease. Distinct
 * from a decline — the listing reopens for new offers. Either party may report it.
 */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function reportFallThrough(offerId: string): Promise<OfferResult<true>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const { error } = await callRpc<unknown>('report_fall_through', [{ value: offerId, cast: 'uuid' }]);
  if (error) return rpcError(error);

  void notifyOffer(offerId);
  return { data: true };
}

// ── Reads ─────────────────────────────────────────────────────────────────────

interface MyOfferRow {
  id: string;
  listing_id: string;
  current_amount: string;
  state: OfferState;
  close_reason: OfferCloseReason | null;
  ghost: boolean;
  last_actor_role: OfferActorRole;
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  updated_at: string;
  listing_title: string;
  listing_price: string;
  advisor_name: string | null;
  requirement_id: string | null;
  cover_url: string | null;
}

/**
 * The tenant's "My offers" list, keyset-paginated (never offset): the cursor is
 * the last row's (updatedAt, id). A short page (< PAGE_SIZE) means the end.
 */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function getMyOffers(cursor?: OffersCursor | null): Promise<OfferResult<OffersPage>> {
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const { data, error } = await callRpc<MyOfferRow[]>('get_my_offers', [
    OFFERS_PAGE_SIZE,
    { value: cursor?.updatedAt ?? null, cast: 'timestamptz' },
    { value: cursor?.id ?? null, cast: 'uuid' },
  ]);
  if (error) return rpcError(error);

  const items: MyOffer[] = ((data as MyOfferRow[]) ?? []).map((r) => ({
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
    requirementId: r.requirement_id ?? null,
    coverUrl: resolveMediaUrl(r.cover_url) ?? null,
  }));
  const nextCursor =
    items.length < OFFERS_PAGE_SIZE
      ? null
      : { updatedAt: items[items.length - 1].updatedAt, id: items[items.length - 1].id };
  return { data: { items, nextCursor } };
}

interface OfferEventRow {
  id: string;
  actor_role: OfferActorRole;
  type: OfferEventType;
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
  occupant_type: OccupantType | null;
  has_pets: boolean;
  initial_amount: string;
  current_amount: string;
  state: OfferState;
  close_reason: OfferCloseReason | null;
  ghost: boolean;
  last_actor_role: OfferActorRole;
  viewer_role: OfferActorRole;
  events: OfferEventRow[];
}

/** Full negotiation thread (header + event history), party-scoped by the RPC. */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function getOfferThread(offerId: string): Promise<OfferResult<OfferThread>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const { data, error } = await callRpc<OfferThreadRow | null>('get_offer_thread', [
    { value: offerId, cast: 'uuid' },
  ]);
  if (error) return rpcError(error);
  if (!data) return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };

  const r = data as OfferThreadRow;
  return {
    data: {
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
    },
  };
}

/** Post-acceptance contact routing (direct phone vs. managed call center). */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function getOfferContact(offerId: string): Promise<OfferResult<OfferContact>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const { data, error } = await callRpc('get_offer_contact', [{ value: offerId, cast: 'uuid' }]);
  if (error) return rpcError(error);

  const r = data as
    | { mode: 'call_center'; advisor_name: string | null }
    | { mode: 'direct'; name: string; phone: string };
  return {
    data: r.mode === 'call_center' ? { mode: 'call_center', advisorName: r.advisor_name } : r,
  };
}

interface OfferCountRow {
  listing_id: string;
  offer_count: number;
}

/**
 * Safe aggregate "N people negotiating" signal per listing (no PII). Public —
 * anon + authenticated. Returns a plain record keyed by listing id (serializable
 * across the action boundary); listings with zero live offers are omitted.
 */
// permissions: n/a — public by design: the "N people negotiating" badge on listing cards is an aggregate count with no PII, served to guests by the get_public_offer_counts RPC
export async function getActiveOfferCounts(listingIds: string[]): Promise<Record<string, number>> {
  const valid = listingIds.filter((id) => z.string().uuid().safeParse(id).success);
  if (valid.length === 0) return {};

  try {
    // Set-returning (`RETURNS TABLE(listing_id, offer_count)`) and legitimately
    // callable by a guest — this is the "N people negotiating" badge on public
    // listing cards, so it must work with no session. Both are opted into
    // explicitly rather than inferred; see `callRpc`'s options.
    const { data, error } = await callRpc<OfferCountRow[]>(
      'get_public_offer_counts',
      [{ value: valid, cast: 'uuid[]' }],
      { allowAnonymous: true, returnsSet: true },
    );
    if (error) throw new Error(error.message);
    const out: Record<string, number> = {};
    for (const row of (data as OfferCountRow[]) ?? []) out[row.listing_id] = row.offer_count;
    return out;
  } catch (err: unknown) {
    logger.error({ action: 'getActiveOfferCounts', error_type: getErrorName(err) });
    return {};
  }
}
