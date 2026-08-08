'use server';
import { z } from 'zod';
import { prisma, Prisma } from '@Gezalink/database';
import { appError, err } from './errors';
import { getMyProfile } from './profile';

// Sentinel that matches no row, so an admin with no resolvable assignment sees
// nothing rather than everything (same pattern as listing-reports.ts).
const NO_MATCH_UUID = '00000000-0000-0000-0000-000000000000';

// Read-only admin view of tenant offers ("Send Offer") on a listing. Writes all
// happen from the mobile app via SECURITY DEFINER RPCs; the portal only surfaces
// the negotiation thread for oversight on the listing-detail page.

export interface OfferEventView {
  id: string;
  actor_role: 'tenant' | 'owner';
  type: string;
  amount: string | null;
  created_at: string;
}

export interface ListingOfferView {
  id: string;
  tenant_name: string;
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  lease_duration_months: number | null;
  occupant_type: string | null;
  has_pets: boolean;
  initial_amount: string;
  current_amount: string;
  status: string;
  last_actor_role: 'tenant' | 'owner';
  created_at: string;
  updated_at: string;
  events: OfferEventView[];
}

const ALLOWED_ROLES = ['super_admin', 'city_admin', 'subcity_admin', 'local_broker'];

export async function getListingOffers(listingId: string) {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ALLOWED_ROLES.includes(actor.role)) {
    return { data: null, error: appError('FORBIDDEN', 'Forbidden') };
  }
  // Guard against non-UUID route params so the uuid column lookup can't throw.
  if (!z.string().uuid().safeParse(listingId).success) {
    return { data: [] as ListingOfferView[], error: null };
  }

  // Geo-/assignment-scope the listing the same way the admin layer does
  // elsewhere: without this any allowed role could read every offer (and every
  // tenant name) on any listing by passing an arbitrary id. super_admin sees
  // all; city/subcity admins are bound to their assignment; a broker only sees
  // offers on the listings they manage.
  const where: Prisma.OfferWhereInput = { listing_id: listingId };
  if (actor.role === 'city_admin') {
    const cityAdmin = await prisma.cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    where.listing = { sub_city: { city_id: cityAdmin?.assigned_city_id ?? NO_MATCH_UUID } };
  } else if (actor.role === 'subcity_admin') {
    const subcityAdmin = await prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city_id: true },
    });
    where.listing = { sub_city_id: subcityAdmin?.assigned_sub_city_id ?? NO_MATCH_UUID };
  } else if (actor.role === 'local_broker') {
    where.listing = { local_broker_id: actor.id };
  }

  try {
    const offers = await prisma.offer.findMany({
      where,
      orderBy: { updated_at: 'desc' },
      include: {
        tenant: { select: { full_name: true } },
        events: { orderBy: { created_at: 'asc' } },
      },
    });

    const data: ListingOfferView[] = offers.map((o) => ({
      id: o.id,
      tenant_name: o.tenant.full_name,
      occupant_count: o.occupant_count,
      move_in_date: o.move_in_date.toISOString(),
      move_in_end_date: o.move_in_end_date ? o.move_in_end_date.toISOString() : null,
      lease_duration_months: o.lease_duration_months,
      occupant_type: o.occupant_type,
      has_pets: o.has_pets,
      initial_amount: o.initial_amount.toString(),
      current_amount: o.current_amount.toString(),
      status: o.status,
      last_actor_role: o.last_actor_role,
      created_at: o.created_at.toISOString(),
      updated_at: o.updated_at.toISOString(),
      events: o.events.map((e) => ({
        id: e.id,
        actor_role: e.actor_role,
        type: e.type,
        amount: e.amount?.toString() ?? null,
        created_at: e.created_at.toISOString(),
      })),
    }));

    return { data, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Advisor offer work-queue (managed marketplace).
//
// The call-center advisor assigned to a high-value offer works it in PRIORITY
// order. Priority is an aging queue (same shape as the Lead 2h SLA), not a raw
// score — see marketplace-app/docs/adr-offer-advisor.md:
//   Layer A  SLA bucket (dominant): breached > overdue > fresh > buyer_turn.
//   Layer B  within a bucket, a weighted conversion score (0..1).
// A breached offer outranks any fresh one regardless of amount — that is the
// response-rate / trust guarantee.
// ─────────────────────────────────────────────────────────────────────────────

/** Hours an owner-turn offer may sit before it is overdue / breached. */
const SLA_OVERDUE_HOURS = 8;
const SLA_BREACHED_HOURS = 24;

export type OfferPriorityBucket = 'breached' | 'overdue' | 'fresh' | 'buyer_turn';

const BUCKET_RANK: Record<OfferPriorityBucket, number> = {
  breached: 0,
  overdue: 1,
  fresh: 2,
  buyer_turn: 3,
};

export interface AdvisorOfferRow {
  id: string;
  tenant_name: string;
  advisor_name: string | null;
  listing: { id: string; title: string; price: string; sub_city: string; city: string };
  current_amount: string;
  status: string;
  last_actor_role: 'tenant' | 'owner';
  rounds: number;
  updated_at: string;
  created_at: string;
  priority: {
    bucket: OfferPriorityBucket;
    /** 0..1, higher is more urgent — the within-bucket tiebreak. */
    score: number;
    /** Hours since it became the owner's turn (0 for a buyer-turn offer). */
    hours_waiting: number;
    /** current_amount / asking price, capped at 1. */
    offer_strength: number;
  };
}

interface Priceable {
  status: string;
  updated_at: Date;
  move_in_date: Date;
  lease_duration_months: number | null;
  current_amount: { toString(): string };
  listing_price: number;
  rounds: number;
}

/** How well the buyer fits (sooner move-in + longer lease → better). 0..1. */
function buyerFit(o: Priceable): number {
  const daysToMoveIn = (o.move_in_date.getTime() - Date.now()) / 86_400_000;
  const moveInScore = daysToMoveIn <= 0 ? 1 : Math.max(0, 1 - daysToMoveIn / 90);
  const leaseScore = o.lease_duration_months ? Math.min(o.lease_duration_months / 12, 1) : 0.5;
  return 0.5 * moveInScore + 0.5 * leaseScore;
}

function computeOfferPriority(o: Priceable): AdvisorOfferRow['priority'] {
  const hoursWaiting =
    o.status === 'awaiting_owner' ? Math.max(0, (Date.now() - o.updated_at.getTime()) / 3_600_000) : 0;
  const asking = o.listing_price;
  const current = Number(o.current_amount.toString()) || 0;
  const offerStrength = asking > 0 ? Math.min(current / asking, 1) : 0;

  // Layer A — SLA bucket.
  let bucket: OfferPriorityBucket;
  if (o.status === 'awaiting_tenant') bucket = 'buyer_turn';
  else if (hoursWaiting >= SLA_BREACHED_HOURS) bucket = 'breached';
  else if (hoursWaiting >= SLA_OVERDUE_HOURS) bucket = 'overdue';
  else bucket = 'fresh';

  // Layer B — weighted conversion score.
  const ageFactor = Math.min(Math.log10(1 + hoursWaiting) / Math.log10(1 + SLA_BREACHED_HOURS), 1);
  const listingStakes = asking > 0 ? Math.min(Math.log10(asking) / 8, 1) : 0; // ~log magnitude of price
  const momentum = Math.min(o.rounds / 6, 1);
  const score =
    0.35 * ageFactor + 0.3 * offerStrength + 0.15 * buyerFit(o) + 0.1 * listingStakes + 0.1 * momentum;

  return { bucket, score, hours_waiting: hoursWaiting, offer_strength: offerStrength };
}

/**
 * The signed-in advisor's live offer queue, priority-ordered. A `call_center_agent`
 * sees the offers assigned to them; `super_admin` sees every assigned managed
 * offer for oversight.
 */
export async function getAdvisorOfferQueue(): Promise<{ data: AdvisorOfferRow[] | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!['super_admin', 'call_center_agent'].includes(actor.role)) {
    return { data: null, error: appError('FORBIDDEN', 'Advisors only.') };
  }

  try {
    const offers = await prisma.offer.findMany({
      where: {
        status: { in: ['awaiting_owner', 'awaiting_tenant'] },
        // Agents see their own assignments; super_admin sees all assigned offers.
        ...(actor.role === 'super_admin'
          ? { assigned_advisor_id: { not: null } }
          : { assigned_advisor_id: actor.id }),
      },
      select: {
        id: true,
        current_amount: true,
        status: true,
        last_actor_role: true,
        move_in_date: true,
        lease_duration_months: true,
        created_at: true,
        updated_at: true,
        tenant: { select: { full_name: true } },
        assigned_advisor: { select: { full_name: true } },
        listing: {
          select: {
            id: true,
            title: true,
            price: true,
            sub_city: { select: { name: true, city: { select: { name: true } } } },
          },
        },
        _count: { select: { events: true } },
      },
    });

    const rows: AdvisorOfferRow[] = offers.map((o) => {
      const priority = computeOfferPriority({
        status: o.status,
        updated_at: o.updated_at,
        move_in_date: o.move_in_date,
        lease_duration_months: o.lease_duration_months,
        current_amount: o.current_amount,
        listing_price: Number(o.listing.price.toString()) || 0,
        rounds: o._count.events,
      });
      return {
        id: o.id,
        tenant_name: o.tenant.full_name,
        advisor_name: o.assigned_advisor?.full_name ?? null,
        listing: {
          id: o.listing.id,
          title: o.listing.title,
          price: o.listing.price.toString(),
          sub_city: o.listing.sub_city.name,
          city: o.listing.sub_city.city.name,
        },
        current_amount: o.current_amount.toString(),
        status: o.status,
        last_actor_role: o.last_actor_role,
        rounds: o._count.events,
        updated_at: o.updated_at.toISOString(),
        created_at: o.created_at.toISOString(),
        priority,
      };
    });

    // Layer A dominates (bucket rank asc); Layer B (score) is the within-bucket tiebreak.
    rows.sort((a, b) => {
      const bucketDelta = BUCKET_RANK[a.priority.bucket] - BUCKET_RANK[b.priority.bucket];
      return bucketDelta !== 0 ? bucketDelta : b.priority.score - a.priority.score;
    });

    return { data: rows, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
