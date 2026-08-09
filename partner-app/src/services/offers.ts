import { supabase } from '@/lib/supabase';
import type {
  OfferActorRole,
  OfferContact,
  OfferEvent,
  OfferEventType,
  OfferStatus,
  OfferThread,
  OwnerOffer,
} from '@/types';
import { rpc, type Result } from './rpc';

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
 */

/** Keyset page size — mirrors the owner_list_offers RPC default. */
export const OFFERS_PAGE_SIZE = 20;

export interface OffersCursor {
  updatedAt: string;
  id: string;
}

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

interface OwnerOfferRow {
  id: string;
  listing_id: string;
  current_amount: string;
  status: OfferStatus;
  last_actor_role: OfferActorRole;
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  updated_at: string;
  tenant_name: string;
  listing_title: string;
  listing_price: string;
}

function mapOwnerOffer(r: OwnerOfferRow): OwnerOffer {
  return {
    id: r.id,
    listingId: r.listing_id,
    currentAmount: r.current_amount,
    status: r.status,
    lastActorRole: r.last_actor_role,
    occupantCount: r.occupant_count,
    moveInDate: r.move_in_date,
    moveInEndDate: r.move_in_end_date,
    updatedAt: r.updated_at,
    tenantName: r.tenant_name,
    listingTitle: r.listing_title,
    listingPrice: r.listing_price,
  };
}

/** One keyset page of offers on the broker's managed listings, newest activity first. */
export async function fetchOwnerOffers(cursor?: OffersCursor | null): Promise<Result<OffersPage>> {
  const res = await rpc<OwnerOfferRow[]>('owner_list_offers', {
    p_limit: OFFERS_PAGE_SIZE,
    p_cursor_updated_at: cursor?.updatedAt ?? null,
    p_cursor_id: cursor?.id ?? null,
  });
  if (res.error !== null) return res;
  const items = (res.data ?? []).map(mapOwnerOffer);
  const nextCursor =
    items.length < OFFERS_PAGE_SIZE
      ? null
      : { updatedAt: items[items.length - 1].updatedAt, id: items[items.length - 1].id };
  return { data: { items, nextCursor }, error: null };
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
  occupant_type: OfferThread['occupantType'];
  has_pets: boolean;
  initial_amount: string;
  current_amount: string;
  status: OfferStatus;
  last_actor_role: OfferActorRole;
  viewer_role: OfferActorRole;
  events: OfferEventRow[];
}

export async function fetchOfferThread(offerId: string): Promise<Result<OfferThread>> {
  const res = await rpc<OfferThreadRow>('get_offer_thread', { p_offer_id: offerId });
  if (res.error !== null) return res;
  const r = res.data;
  const thread: OfferThread = {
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
    events: (r.events ?? []).map(
      (e): OfferEvent => ({
        id: e.id,
        actorRole: e.actor_role,
        type: e.type,
        amount: e.amount,
        createdAt: e.created_at,
      }),
    ),
  };
  return { data: thread, error: null };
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
