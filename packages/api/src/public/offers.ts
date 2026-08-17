'use server';

import { z } from 'zod';
import { createClient, getServerSession } from '../auth';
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
  type OfferContact,
  type OfferEventType,
  type OfferInput,
  type OfferResult,
  type OfferStatus,
  type OfferThread,
  type OffersCursor,
  type OffersPage,
} from './offers-core';
import * as Sentry from '@sentry/nextjs';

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
 * After each mutating RPC we best-effort invoke the `notify-offer` edge function
 * for the counterparty's push; the in-app notification row is already written by
 * the RPC, so push failing never blocks the action (mobile `offers-repo.ts`).
 *
 * Pure/client-safe helpers and shared types live in `offers-core.ts` — a
 * `'use server'` module may only export async functions.
 */

function rpcError(error: { message?: string } | null): OfferResult<never> {
  const code = error?.message ?? '';
  return { error: friendlyOfferError(code), code };
}

/** Best-effort counterparty push (in-app row already committed by the RPC). */
async function notifyOffer(
  supabase: Awaited<ReturnType<typeof createClient>>,
  offerId: string,
): Promise<void> {
  try {
    await supabase.functions.invoke('notify-offer', { body: { offer_id: offerId } });
  } catch {
    /* push is best-effort — the in-app notification still lands */
  }
}

// ── Writes ────────────────────────────────────────────────────────────────────

/** Tenant submits a new offer; returns the new offer id. */
export async function submitOffer(input: OfferInput): Promise<OfferResult<{ offerId: string }>> {
  return Sentry.startSpan({ name: 'submitOffer', op: 'function' }, async () => {
    const parsed = offerInputSchema.safeParse(input);
    if (!parsed.success) return { error: OFFER_ERROR_MESSAGES.invalid_amount, code: 'invalid_amount' };

    const { data: { user } } = await getServerSession();
    if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('submit_offer', {
      p_listing_id: parsed.data.listingId,
      p_amount: parsed.data.amount,
      p_occupant_count: parsed.data.occupantCount,
      p_move_in_date: parsed.data.moveInDate,
      p_move_in_end: parsed.data.moveInEndDate ?? null,
      p_lease_duration_months: parsed.data.leaseDurationMonths ?? null,
      p_occupant_type: parsed.data.occupantType ?? null,
      p_has_pets: parsed.data.hasPets ?? false,
    });
    if (error) return rpcError(error);

    const offerId = data as string;
    void notifyOffer(supabase, offerId);
    logger.info({ action: 'submitOffer', success: true });
    return { data: { offerId } };
  });
}

/** Accept / decline / counter — by whichever party's turn it is. Returns new status. */
export async function respondToOffer(
  offerId: string,
  action: 'accept' | 'decline' | 'counter',
  /** ETB counter amount as a decimal string (no-float rule); required for 'counter'. */
  counterAmount?: string,
): Promise<OfferResult<{ status: OfferStatus }>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  if (action === 'counter' && (!counterAmount || !isDecimalAmount(counterAmount))) {
    return { error: OFFER_ERROR_MESSAGES.invalid_amount, code: 'invalid_amount' };
  }

  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('respond_offer', {
    p_offer_id: offerId,
    p_action: action,
    p_counter_amount: counterAmount ?? null,
  });
  if (error) return rpcError(error);

  void notifyOffer(supabase, offerId);
  return { data: { status: (data as { status: OfferStatus }).status } };
}

/** Tenant withdraws a still-pending offer. */
export async function withdrawOffer(offerId: string): Promise<OfferResult<true>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('withdraw_offer', { p_offer_id: offerId });
  if (error) return rpcError(error);

  void notifyOffer(supabase, offerId);
  return { data: true };
}

/**
 * Report that an *accepted* arrangement fell through before the lease. Distinct
 * from a decline — the listing reopens for new offers. Either party may report it.
 */
export async function reportFallThrough(offerId: string): Promise<OfferResult<true>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('report_fall_through', { p_offer_id: offerId });
  if (error) return rpcError(error);

  void notifyOffer(supabase, offerId);
  return { data: true };
}

// ── Reads ─────────────────────────────────────────────────────────────────────

interface MyOfferRow {
  id: string;
  listing_id: string;
  current_amount: string;
  status: OfferStatus;
  last_actor_role: OfferActorRole;
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  updated_at: string;
  listing_title: string;
  listing_price: string;
  advisor_name: string | null;
  cover_url: string | null;
}

/**
 * The tenant's "My offers" list, keyset-paginated (never offset): the cursor is
 * the last row's (updatedAt, id). A short page (< PAGE_SIZE) means the end.
 */
export async function getMyOffers(cursor?: OffersCursor | null): Promise<OfferResult<OffersPage>> {
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_my_offers', {
    p_limit: OFFERS_PAGE_SIZE,
    p_cursor_updated_at: cursor?.updatedAt ?? null,
    p_cursor_id: cursor?.id ?? null,
  });
  if (error) return rpcError(error);

  const items: MyOffer[] = ((data as MyOfferRow[]) ?? []).map((r) => ({
    id: r.id,
    listingId: r.listing_id,
    currentAmount: r.current_amount,
    status: r.status,
    lastActorRole: r.last_actor_role,
    occupantCount: r.occupant_count,
    moveInDate: r.move_in_date,
    moveInEndDate: r.move_in_end_date,
    updatedAt: r.updated_at,
    listingTitle: r.listing_title,
    listingPrice: r.listing_price,
    advisorName: r.advisor_name,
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
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  lease_duration_months: number | null;
  occupant_type: OccupantType | null;
  has_pets: boolean;
  initial_amount: string;
  current_amount: string;
  status: OfferStatus;
  last_actor_role: OfferActorRole;
  viewer_role: OfferActorRole;
  events: OfferEventRow[];
}

/** Full negotiation thread (header + event history), party-scoped by the RPC. */
export async function getOfferThread(offerId: string): Promise<OfferResult<OfferThread>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_offer_thread', { p_offer_id: offerId });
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
      occupantCount: r.occupant_count,
      moveInDate: r.move_in_date,
      moveInEndDate: r.move_in_end_date,
      leaseDurationMonths: r.lease_duration_months,
      occupantType: r.occupant_type,
      hasPets: !!r.has_pets,
      initialAmount: r.initial_amount,
      currentAmount: r.current_amount,
      status: r.status,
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
export async function getOfferContact(offerId: string): Promise<OfferResult<OfferContact>> {
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: OFFER_ERROR_MESSAGES.offer_not_found, code: 'offer_not_found' };
  }
  const { data: { user } } = await getServerSession();
  if (!user) return { error: OFFER_ERROR_MESSAGES.unauthenticated, code: 'unauthenticated' };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_offer_contact', { p_offer_id: offerId });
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
export async function getActiveOfferCounts(listingIds: string[]): Promise<Record<string, number>> {
  const valid = listingIds.filter((id) => z.string().uuid().safeParse(id).success);
  if (valid.length === 0) return {};

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('get_public_offer_counts', { p_listing_ids: valid });
    if (error) throw error;
    const out: Record<string, number> = {};
    for (const row of (data as OfferCountRow[]) ?? []) out[row.listing_id] = row.offer_count;
    return out;
  } catch (err: any) {
    logger.error({ action: 'getActiveOfferCounts', error_type: err?.name });
    return {};
  }
}
