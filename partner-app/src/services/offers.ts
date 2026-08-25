import { supabase } from '@/lib/supabase';
import type { OfferContact, OfferFilterBucket, OfferStatus, OfferThread, OwnerOffer } from '@/types';
import {
  mapOfferThreadRow,
  mapOwnerOfferRow,
  nextOffersCursor,
  type OffersCursor,
  type OfferThreadRow,
  type OwnerOfferRow,
} from './offers-map';
import { rpc, type Result } from './rpc';

export type { OffersCursor } from './offers-map';

/**
 * Broker offers / negotiation. The partner app talks to Supabase directly, so
 * everything goes through the SECURITY DEFINER offer RPCs (scoped to auth.uid()).
 * On broker-managed listings the server resolves the non-tenant party as
 * coalesce(local_broker_id, owner_id), so the signed-in broker is authorized to
 * list, open, and respond to offers under the 'owner' OfferActorRole.
 *
 * After every mutating RPC we fire the `notify-offer` edge function so the tenant
 * gets a push; the in-app row is already written by the RPC, so push is
 * best-effort and never blocks the action.
 *
 * Row → domain mapping and the keyset cursor live in ./offers-map (dependency-free
 * so they're unit-testable without the RN/Supabase client).
 */

/** Keyset page size — mirrors the owner_list_offers RPC default. */
export const OFFERS_PAGE_SIZE = 20;

export interface OffersPage {
  items: OwnerOffer[];
  nextCursor: OffersCursor | null;
}

/** Best-effort push to the tenant (the in-app notification row is committed by the RPC). */
async function notifyOffer(offerId: string): Promise<void> {
  try {
    await supabase.functions.invoke('notify-offer', { body: { offer_id: offerId } });
  } catch {
    /* push is best-effort — the in-app notification still lands */
  }
}

/** One keyset page of offers on the broker's managed listings, newest activity first. */
export async function fetchOwnerOffers(
  bucket: OfferFilterBucket = 'all',
  cursor?: OffersCursor | null,
): Promise<Result<OffersPage>> {
  const res = await rpc<OwnerOfferRow[]>('owner_list_offers', {
    p_limit: OFFERS_PAGE_SIZE,
    p_cursor_updated_at: cursor?.updatedAt ?? null,
    p_cursor_id: cursor?.id ?? null,
    p_bucket: bucket,
  });
  if (res.error !== null) return res;
  const items = (res.data ?? []).map(mapOwnerOfferRow);
  return { data: { items, nextCursor: nextOffersCursor(items, OFFERS_PAGE_SIZE) }, error: null };
}

export async function fetchOfferThread(offerId: string): Promise<Result<OfferThread>> {
  const res = await rpc<OfferThreadRow>('get_offer_thread', { p_offer_id: offerId });
  if (res.error !== null) return res;
  return { data: mapOfferThreadRow(res.data), error: null };
}

/**
 * Accept / decline / counter as the broker (the non-tenant party). `counterAmount`
 * is an ETB decimal string (no-float rule); PostgREST coerces it to numeric.
 */
export async function respondToOffer(
  offerId: string,
  action: 'accept' | 'decline' | 'counter',
  counterAmount?: string,
): Promise<Result<{ status: OfferStatus }>> {
  const res = await rpc<{ status: OfferStatus }>('respond_offer', {
    p_offer_id: offerId,
    p_action: action,
    p_counter_amount: counterAmount ?? null,
  });
  if (!res.error) void notifyOffer(offerId);
  return res;
}

/**
 * Report that an *accepted* arrangement fell through before the lease. Distinct
 * from a decline — the listing reopens for new offers. Either party may report it.
 */
export async function reportFallThrough(offerId: string): Promise<Result<{ status: OfferStatus }>> {
  const res = await rpc<{ status: OfferStatus }>('report_fall_through', { p_offer_id: offerId });
  if (!res.error) void notifyOffer(offerId);
  return res;
}

/** Post-acceptance contact routing (direct tenant phone vs. managed call center). */
export async function fetchOfferContact(offerId: string): Promise<Result<OfferContact>> {
  const res = await rpc<
    | { mode: 'call_center'; advisor_name: string | null }
    | { mode: 'direct'; name: string; phone: string }
  >('get_offer_contact', { p_offer_id: offerId });
  if (res.error !== null) return res;
  const r = res.data;
  return {
    data: r.mode === 'call_center' ? { mode: 'call_center', advisorName: r.advisor_name } : r,
    error: null,
  };
}
