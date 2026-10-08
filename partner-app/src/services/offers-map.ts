// Pure row → domain mappers and keyset-cursor helper for the offers service.
// Deliberately free of any runtime imports (types only) so it can be unit-tested
// under `node --test` without pulling in the React Native / Supabase client that
// `offers.ts` depends on.

import type {
  OfferActorRole,
  OfferCloseReason,
  OfferEvent,
  OfferEventType,
  OfferState,
  OfferThread,
  OwnerOffer,
} from '@/types';

export interface OffersCursor {
  updatedAt: string;
  id: string;
}

export interface OwnerOfferRow {
  id: string;
  listing_id: string;
  current_amount: string;
  /** v2 state. The row also carries a legacy `status`, which is never read. */
  state: OfferState;
  close_reason: OfferCloseReason | null;
  /** `ghost_at` is set: the other side has gone quiet. */
  ghost: boolean;
  last_actor_role: OfferActorRole;
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  updated_at: string;
  backup_queued_at: string | null;
  tenant_name: string;
  advisor_name: string | null;
  advisor_phone: string | null;
  listing_title: string;
  listing_price: string;
}

export function mapOwnerOfferRow(r: OwnerOfferRow): OwnerOffer {
  return {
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
    backupQueuedAt: r.backup_queued_at ?? null,
    tenantName: r.tenant_name,
    advisorName: r.advisor_name ?? null,
    advisorPhone: r.advisor_phone ?? null,
    listingTitle: r.listing_title,
    listingPrice: r.listing_price,
  };
}

/**
 * Keyset cursor for the next page: null once a short page signals the end,
 * otherwise the last row's (updatedAt, id) pair.
 */
export function nextOffersCursor(items: OwnerOffer[], pageSize: number): OffersCursor | null {
  if (items.length < pageSize) return null;
  const last = items[items.length - 1];
  return { updatedAt: last.updatedAt, id: last.id };
}

interface OfferEventRow {
  id: string;
  actor_role: OfferActorRole;
  type: OfferEventType;
  amount: string | null;
  created_at: string;
}

export interface OfferThreadRow {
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
  last_actor_role: OfferActorRole;
  backup_queued_at: string | null;
  viewer_role: OfferActorRole;
  events: OfferEventRow[];
}

export function mapOfferThreadRow(r: OfferThreadRow): OfferThread {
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
    backupQueuedAt: r.backup_queued_at ?? null,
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
}
