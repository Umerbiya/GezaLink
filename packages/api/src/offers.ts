'use server';
import { z } from 'zod';
import { prisma, Prisma } from '@Gezalink/database';
import { appError, err } from './errors';
import { getMyProfile } from './profile';
import { getServerSession } from './auth';
import { callRpc } from './rpc';
import { assertActiveAssignment } from './session-security';
import { resolveCustomerIdentity } from './customer-identity';
import { OFFER_WARNING_HOURS, OFFER_BREACH_HOURS } from './call-center-sla';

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

// A hot listing can accumulate many offers; page them (cursor, never offset) the
// same way the platform reports do (reports.ts).
const OFFERS_PAGE = 20;

interface ListingOffersPage {
  data: ListingOfferView[];
  nextCursor: string | null;
  error: null;
}
type ListingOffersResult =
  | ListingOffersPage
  | { data: null; nextCursor: null; error: ReturnType<typeof appError> };

export async function getListingOffers(listingId: string, cursor?: string): Promise<ListingOffersResult> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, nextCursor: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ALLOWED_ROLES.includes(actor.role)) {
    return { data: null, nextCursor: null, error: appError('FORBIDDEN', 'Forbidden') };
  }
  // Guard against non-UUID route params so the uuid column lookup can't throw.
  if (!z.string().uuid().safeParse(listingId).success) {
    return { data: [], nextCursor: null, error: null };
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
      // Keyset order: id is the unique tiebreak so equal updated_at rows page cleanly.
      orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
      take: OFFERS_PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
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

    return {
      data,
      nextCursor: offers.length === OFFERS_PAGE ? offers[offers.length - 1].id : null,
      error: null,
    };
  } catch (e) {
    console.error('[Error]', e);
    return { data: null, nextCursor: null, error: appError('INTERNAL', 'An unexpected error occurred') };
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

// The §4 ladder thresholds: `overdue` at the 12h auto-SMS mark, `breached` at
// the 48h ghost mark — imported above from call-center-sla.ts (Phase 5)
// rather than redeclared here. An offer that crosses 48h is flipped to
// `ghost` by the SLA cron and leaves this (awaiting-only) queue for the ghost
// queue, so `breached` here only ever covers the gap before the next hourly
// sweep.

// This is a live work queue of high-value ACTIVE negotiations, not a historical
// archive — it's naturally bounded, and it can't be keyset-paginated because the
// priority ranking is computed in-app over the whole set (a breached offer must
// outrank any fresh one regardless of where a DB cursor would slice it). So we
// load it whole, capped to keep a pathological super_admin view (every assigned
// active offer, platform-wide) from fetching unbounded rows. If the cap is ever
// hit the oldest-active offers win — the ones deepest past their SLA.
const ADVISOR_QUEUE_CAP = 500;

export type OfferPriorityBucket = 'ghost' | 'breached' | 'overdue' | 'fresh' | 'buyer_turn';

const BUCKET_RANK: Record<OfferPriorityBucket, number> = {
  ghost: 0,
  breached: 1,
  overdue: 2,
  fresh: 3,
  buyer_turn: 4,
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
  /** Set only once the SLA cron has flipped the offer to `ghost`. */
  ghost_at: Date | null;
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
    o.status === 'ghost' && o.ghost_at
      ? Math.max(0, (Date.now() - o.ghost_at.getTime()) / 3_600_000)
      : o.status === 'awaiting_owner'
        ? Math.max(0, (Date.now() - o.updated_at.getTime()) / 3_600_000)
        : 0;
  const asking = o.listing_price;
  const current = Number(o.current_amount.toString()) || 0;
  const offerStrength = asking > 0 ? Math.min(current / asking, 1) : 0;

  // Layer A — SLA bucket. A ghosted offer already breached its SLA by
  // definition (that's what flipped its status), so it outranks everything.
  let bucket: OfferPriorityBucket;
  if (o.status === 'ghost') bucket = 'ghost';
  else if (o.status === 'awaiting_tenant') bucket = 'buyer_turn';
  else if (hoursWaiting >= OFFER_BREACH_HOURS) bucket = 'breached';
  else if (hoursWaiting >= OFFER_WARNING_HOURS) bucket = 'overdue';
  else bucket = 'fresh';

  // Layer B — weighted conversion score.
  const ageFactor = Math.min(Math.log10(1 + hoursWaiting) / Math.log10(1 + OFFER_BREACH_HOURS), 1);
  const listingStakes = asking > 0 ? Math.min(Math.log10(asking) / 8, 1) : 0; // ~log magnitude of price
  const momentum = Math.min(o.rounds / 6, 1);
  const score =
    0.35 * ageFactor + 0.3 * offerStrength + 0.15 * buyerFit(o) + 0.1 * listingStakes + 0.1 * momentum;

  return { bucket, score, hours_waiting: hoursWaiting, offer_strength: offerStrength };
}

/**
 * The signed-in advisor's live offer queue, priority-ordered.
 *
 * Who sees what (advisor-role plan §5):
 *   • advisor           — their own assigned offers. The queue's primary owner.
 *   • call_center_agent — the same self-scoped view, kept ALIVE after the §4
 *     resolver cutover on purpose (plan open decision 2, "keep access until
 *     closed"): pre-split offers still point at agent profiles and are not
 *     reassigned mid-negotiation, so pulling their queue would strand live work
 *     with no assignee who can see it. The pool for NEW offers is advisors only,
 *     so this view drains to empty on its own.
 *   • super_admin       — every advisor-assigned offer, platform-wide.
 *   • city_admin / subcity_admin — READ-ONLY oversight of the advisors they
 *     manage (§6.3 gives them block/unblock over exactly that set): offers whose
 *     assignee has an AdvisorProfile inside their city / sub-city. Legacy
 *     agent-assigned offers are deliberately absent — an agent is not theirs to
 *     manage, and call-center oversight has its own surfaces.
 */
const ADVISOR_QUEUE_ROLES = ['super_admin', 'advisor', 'call_center_agent', 'city_admin', 'subcity_admin'];

export async function getAdvisorOfferQueue(): Promise<{ data: AdvisorOfferRow[] | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ADVISOR_QUEUE_ROLES.includes(actor.role)) {
    return { data: null, error: appError('FORBIDDEN', 'Advisors only.') };
  }

  // Scope filter, resolved before the query so the three shapes stay one query.
  // Same NO_MATCH_UUID posture as getListingOffers above: an admin whose own
  // assignment can't be resolved sees nothing rather than everything.
  let scope: Prisma.OfferWhereInput;
  if (actor.role === 'super_admin') {
    scope = { assigned_advisor_id: { not: null } };
  } else if (actor.role === 'city_admin') {
    const cityAdmin = await prisma.cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    scope = {
      assigned_advisor: {
        advisor: { assigned_sub_city: { city_id: cityAdmin?.assigned_city_id ?? NO_MATCH_UUID } },
      },
    };
  } else if (actor.role === 'subcity_admin') {
    const subcityAdmin = await prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city_id: true },
    });
    scope = {
      assigned_advisor: {
        advisor: { assigned_sub_city_id: subcityAdmin?.assigned_sub_city_id ?? NO_MATCH_UUID },
      },
    };
  } else {
    scope = { assigned_advisor_id: actor.id };
  }

  try {
    const offers = await prisma.offer.findMany({
      where: {
        // `ghost` (Phase 4, §4 Phase 4) included on purpose: an advisor must be
        // able to open and work a ghosted offer of theirs from this same queue
        // — the plan's own instruction is to reuse this queue, not build a
        // second one. The formal ghost call-attempt ladder stays on the
        // call-center-only ghost queue (ghost-offers.ts); this only surfaces
        // the offer so the advisor can reach its detail page.
        status: { in: ['awaiting_owner', 'awaiting_tenant', 'ghost'] },
        // Backup-queued offers (§6 Phase 3) have their SLA suspended — a reserve
        // won on another offer paused them, so keep them out of the advisor queue
        // until the reserve breaks and they're revived.
        backup_queued_at: null,
        ...scope,
      },
      // Oldest-active first so the cap (if ever hit) keeps the most-breached
      // owner-turn offers rather than dropping them; the definitive priority sort
      // still runs in-app over everything we load.
      orderBy: { updated_at: 'asc' },
      take: ADVISOR_QUEUE_CAP,
      select: {
        id: true,
        current_amount: true,
        status: true,
        last_actor_role: true,
        move_in_date: true,
        lease_duration_months: true,
        created_at: true,
        updated_at: true,
        ghost_at: true,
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
        ghost_at: o.ghost_at,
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

// ─────────────────────────────────────────────────────────────────────────────
// Advisor actions on a managed offer (managed-offer audit — P3).
//
// Decision: "advisor nudges, owner decides" (docs/managed-offer-todo.md P3). The
// advisor represents the buyer and chases the owner, but the owner stays the sole
// decider of terms — nothing here touches `respond_offer`, the offer status, or
// the offer_events negotiation thread. These are a STAFF-ONLY audit log
// (`offer_advisor_actions`, written from the portal via Prisma):
//   • owner_outreach_logged — advisor recorded an attempt to reach the owner.
//   • owner_nudged          — advisor re-pinged the owner (in-app notification).
//   • note                  — internal advisor note.
// Being staff-only, a note may be free text without breaching the structured-only
// anti-leakage rule that governs the tenant↔owner thread.
// ─────────────────────────────────────────────────────────────────────────────

export type OfferAdvisorActionType = 'owner_outreach_logged' | 'owner_nudged' | 'note';

export interface OfferAdvisorActionView {
  id: string;
  type: OfferAdvisorActionType;
  advisor_name: string | null;
  note: string | null;
  created_at: string;
}

// Owner-turn offers may not be nudged more than once per cooldown, so a busy
// advisor can't spam the owner's inbox by mashing the button.
const NUDGE_COOLDOWN_MS = 12 * 60 * 60 * 1000;

/**
 * Authorize the signed-in actor against a specific managed offer and return the
 * offer context needed to act on it. An `advisor` — or a `call_center_agent`
 * still holding pre-cutover assignments (see getAdvisorOfferQueue above) — may
 * act only on the offers assigned to them; `super_admin` on any advisor-assigned
 * offer. Offers with no advisor (below-threshold, owner-direct) have no advisor
 * surface.
 *
 * Deliberately NARROWER than the queue read: `city_admin`/`subcity_admin` get
 * oversight of their advisors' queues but no write. Nudging an owner or logging
 * an outreach attempt is the assigned advisor's job, and the action log's
 * advisor_id would otherwise name someone who never made the call.
 */
const ADVISOR_ACTION_ROLES = ['super_admin', 'advisor', 'call_center_agent'];

type ResolvedAdvisorOffer = Awaited<ReturnType<typeof loadAdvisorOffer>>;
async function loadAdvisorOffer(offerId: string) {
  return prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      id: true,
      status: true,
      assigned_advisor_id: true,
      tenant_id: true,
      listing: { select: { id: true, owner_id: true, local_broker_id: true } },
    },
  });
}

async function resolveAdvisorOffer(
  offerId: string
): Promise<
  | { error: ReturnType<typeof appError>; actor?: undefined; offer?: undefined }
  | { error?: undefined; actor: { id: string; role: string }; offer: NonNullable<ResolvedAdvisorOffer> }
> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ADVISOR_ACTION_ROLES.includes(actor.role)) {
    return { error: appError('FORBIDDEN', 'Advisors only.') };
  }
  if (!z.string().uuid().safeParse(offerId).success) {
    return { error: appError('NOT_FOUND', 'Offer not found.') };
  }

  const offer = await loadAdvisorOffer(offerId);
  if (!offer || offer.assigned_advisor_id === null) {
    return { error: appError('NOT_FOUND', 'Offer not found.') };
  }
  if (actor.role !== 'super_admin' && offer.assigned_advisor_id !== actor.id) {
    return { error: appError('FORBIDDEN', 'This offer is assigned to another advisor.') };
  }
  return { actor, offer };
}

/** The advisor action log for one managed offer, newest first. */
export async function getOfferAdvisorActions(
  offerId: string
): Promise<{ data: OfferAdvisorActionView[] | null; error: ReturnType<typeof appError> | null }> {
  const resolved = await resolveAdvisorOffer(offerId);
  if (resolved.error) return { data: null, error: resolved.error };

  try {
    const actions = await prisma.offerAdvisorAction.findMany({
      where: { offer_id: offerId },
      orderBy: { created_at: 'desc' },
      include: { advisor: { select: { full_name: true } } },
    });
    const data: OfferAdvisorActionView[] = actions.map((a) => ({
      id: a.id,
      type: a.type as OfferAdvisorActionType,
      advisor_name: a.advisor?.full_name ?? null,
      note: a.note,
      created_at: a.created_at.toISOString(),
    }));
    return { data, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

const recordAdvisorActionSchema = z.object({
  offerId: z.string().uuid(),
  type: z.enum(['owner_outreach_logged', 'owner_nudged', 'note']),
  // Internal, staff-only. Required for a bare note, optional context otherwise.
  note: z.string().trim().max(500).optional(),
});

export type RecordAdvisorActionInput = z.input<typeof recordAdvisorActionSchema>;

/**
 * Record an advisor action on a managed offer. Never mutates the offer's status
 * or the negotiation thread — the owner remains the sole decider of terms. A
 * `owner_nudged` action also drops an in-app notification on the party whose turn
 * it is (coalesce(local_broker_id, owner_id), the same responder rule as
 * respond_offer), rate-limited so the owner isn't spammed.
 */
export async function recordAdvisorAction(
  input: RecordAdvisorActionInput
): Promise<{ data: OfferAdvisorActionView | null; error: ReturnType<typeof appError> | null }> {
  const parsed = recordAdvisorActionSchema.safeParse(input);
  if (!parsed.success) {
    return { data: null, error: appError('VALIDATION_ERROR', 'Invalid advisor action.') };
  }
  const { offerId, type, note } = parsed.data;
  if (type === 'note' && !note) {
    return { data: null, error: appError('VALIDATION_ERROR', 'A note is required.') };
  }

  // A BLOCKED advisor keeps their open cases and their read access (§6.3), but
  // "excluded from new work" has to mean something: nudging an owner and writing
  // to the action log are new work. Without this, blocking an advisor only
  // removed them from the resolver pool and left every existing case fully
  // writable — the block was invisible to the one surface they use.
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const resolved = await resolveAdvisorOffer(offerId);
  if (resolved.error) return { data: null, error: resolved.error };
  const { actor, offer } = resolved;

  // Advisor actions only make sense while there's still a chase to run: an
  // awaiting_* turn, or a ghosted one — logging outreach on a ghosted offer is
  // exactly the informal chase this action exists for (Phase 4, §4 Phase 4),
  // distinct from the ghost queue's own formal call-attempt ladder
  // (logGhostCallAttempt in ghost-offers.ts). Any other status is truly
  // terminal (accepted/declined/expired/…) — nobody's turn to chase.
  const OUTREACH_STATUSES = ['awaiting_owner', 'awaiting_tenant', 'ghost'];
  if (!OUTREACH_STATUSES.includes(offer.status)) {
    return { data: null, error: appError('CONFLICT', 'This offer is no longer active.') };
  }

  try {
    // A nudge targets the owner/broker and only makes sense when it's their turn.
    if (type === 'owner_nudged') {
      if (offer.status !== 'awaiting_owner') {
        return { data: null, error: appError('CONFLICT', "It's not the owner's turn to respond.") };
      }
      const recipientId = offer.listing.local_broker_id ?? offer.listing.owner_id;
      const cutoff = new Date(Date.now() - NUDGE_COOLDOWN_MS);
      const recent = await prisma.offerAdvisorAction.findFirst({
        where: { offer_id: offerId, type: 'owner_nudged', created_at: { gt: cutoff } },
        select: { id: true },
      });
      if (recent) {
        return { data: null, error: appError('CONFLICT', 'The owner was already nudged recently.') };
      }

      const created = await prisma.$transaction(async (tx) => {
        await tx.inAppNotification.create({
          data: {
            recipient_id: recipientId,
            template_id: 'offer_owner_nudge',
            payload: { offer_id: offer.id, listing_id: offer.listing.id } as Prisma.InputJsonValue,
            title: 'A tenant is waiting on your response',
            body: 'Your GezaLink advisor is following up on a pending offer. Please respond so the buyer isn’t left waiting.',
            deep_link: `/offers/${offer.id}`,
          },
        });
        return tx.offerAdvisorAction.create({
          data: { offer_id: offerId, advisor_id: actor.id, type, note: note ?? null },
          include: { advisor: { select: { full_name: true } } },
        });
      });
      return {
        data: {
          id: created.id,
          type: created.type as OfferAdvisorActionType,
          advisor_name: created.advisor?.full_name ?? null,
          note: created.note,
          created_at: created.created_at.toISOString(),
        },
        error: null,
      };
    }

    const created = await prisma.offerAdvisorAction.create({
      data: { offer_id: offerId, advisor_id: actor.id, type, note: note ?? null },
      include: { advisor: { select: { full_name: true } } },
    });
    return {
      data: {
        id: created.id,
        type: created.type as OfferAdvisorActionType,
        advisor_name: created.advisor?.full_name ?? null,
        note: created.note,
        created_at: created.created_at.toISOString(),
      },
      error: null,
    };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Advisor offer detail (docs/advisor/sep_25_implementationplan.md §2.10, §4
// Phase 4) — the per-offer route the portal never had. One managed offer's
// full picture: terms, the tenant↔owner negotiation thread (OfferEvent), the
// staff advisor-action log (OfferAdvisorAction), and — when the offer has
// ghosted — the lister-verification chase riding alongside it. READ-ONLY:
// every write (recordAdvisorAction above, respondToOfferOnBehalf, the ghost
// queue's own resolution actions) stays exactly where it already lives.
//
// Reachable at /admin/advisor/offers/[offerId] — the role list mirrors that
// route prefix's ROUTE_RULES entry exactly (super_admin, advisor, city_admin,
// subcity_admin). call_center_agent is deliberately absent: their legacy
// pre-cutover assignments stay on the queue view (getAdvisorOfferQueue, which
// they keep per the plan's open decision 3) — there is no /admin/advisor route
// for them to land this detail page on.
// ─────────────────────────────────────────────────────────────────────────────

const ADVISOR_OFFER_DETAIL_ROLES = ['super_admin', 'advisor', 'city_admin', 'subcity_admin'];

export interface AdvisorOfferEventView {
  id: string;
  actor_role: 'tenant' | 'owner';
  type: string;
  amount: string | null;
  actor_type: 'self' | 'call_center';
  on_behalf_agent_name: string | null;
  created_at: string;
}

export interface AdvisorOfferListerTask {
  id: string;
  trigger: string;
  attempt_count: number;
  sla_due_at: string;
  overdue: boolean;
}

export interface AdvisorOfferDetailView {
  id: string;
  status: string;
  tenant_name: string;
  advisor_name: string | null;
  listing: { id: string; title: string; price: string; sub_city: string; city: string };
  occupant_count: number;
  move_in_date: string;
  move_in_end_date: string | null;
  lease_duration_months: number | null;
  occupant_type: string | null;
  has_pets: boolean;
  initial_amount: string;
  current_amount: string;
  last_actor_role: 'tenant' | 'owner';
  backup_queued_at: string | null;
  ghost_at: string | null;
  created_at: string;
  updated_at: string;
  events: AdvisorOfferEventView[];
  advisor_actions: OfferAdvisorActionView[];
  lister_task: AdvisorOfferListerTask | null;
}

export async function getAdvisorOfferDetail(
  offerId: string
): Promise<{ data: AdvisorOfferDetailView | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ADVISOR_OFFER_DETAIL_ROLES.includes(actor.role)) {
    return { data: null, error: appError('FORBIDDEN', 'Advisors only.') };
  }
  if (!z.string().uuid().safeParse(offerId).success) {
    return { data: null, error: appError('NOT_FOUND', 'Offer not found.') };
  }

  // Same scope shape as getAdvisorOfferQueue above: super_admin sees every
  // advisor-assigned offer; city/subcity admins are bound to the advisors in
  // their own city/sub-city (read-only oversight); an advisor sees only their
  // own. NO_MATCH_UUID keeps an admin whose own assignment can't be resolved
  // seeing nothing rather than everything, same posture as the rest of this file.
  let scope: Prisma.OfferWhereInput;
  if (actor.role === 'super_admin') {
    scope = { assigned_advisor_id: { not: null } };
  } else if (actor.role === 'city_admin') {
    const cityAdmin = await prisma.cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    scope = {
      assigned_advisor: {
        advisor: { assigned_sub_city: { city_id: cityAdmin?.assigned_city_id ?? NO_MATCH_UUID } },
      },
    };
  } else if (actor.role === 'subcity_admin') {
    const subcityAdmin = await prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city_id: true },
    });
    scope = {
      assigned_advisor: {
        advisor: { assigned_sub_city_id: subcityAdmin?.assigned_sub_city_id ?? NO_MATCH_UUID },
      },
    };
  } else {
    scope = { assigned_advisor_id: actor.id };
  }

  try {
    const offer = await prisma.offer.findFirst({
      where: { id: offerId, ...scope },
      select: {
        id: true,
        status: true,
        occupant_count: true,
        move_in_date: true,
        move_in_end_date: true,
        lease_duration_months: true,
        occupant_type: true,
        has_pets: true,
        initial_amount: true,
        current_amount: true,
        last_actor_role: true,
        backup_queued_at: true,
        ghost_at: true,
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
        events: {
          orderBy: { created_at: 'asc' },
          select: {
            id: true,
            actor_role: true,
            type: true,
            amount: true,
            actor_type: true,
            created_at: true,
            on_behalf_agent: { select: { full_name: true } },
          },
        },
        advisor_actions: {
          orderBy: { created_at: 'desc' },
          select: {
            id: true,
            type: true,
            note: true,
            created_at: true,
            advisor: { select: { full_name: true } },
          },
        },
      },
    });
    if (!offer) return { data: null, error: appError('NOT_FOUND', 'Offer not found.') };

    // The offer is already scoped to this viewer above, so a chase task tied to
    // its offer_id is transitively theirs to see — no separate ownership check
    // needed here (unlike lister-verification.ts's lead/listing-based match,
    // which exists for tasks with no offer_id at all).
    const listerTask = await prisma.listerVerificationTask.findFirst({
      where: { offer_id: offer.id, status: 'open' },
      select: { id: true, trigger: true, attempt_count: true, sla_due_at: true },
    });

    const data: AdvisorOfferDetailView = {
      id: offer.id,
      status: offer.status,
      tenant_name: offer.tenant.full_name,
      advisor_name: offer.assigned_advisor?.full_name ?? null,
      listing: {
        id: offer.listing.id,
        title: offer.listing.title,
        price: offer.listing.price.toString(),
        sub_city: offer.listing.sub_city.name,
        city: offer.listing.sub_city.city.name,
      },
      occupant_count: offer.occupant_count,
      move_in_date: offer.move_in_date.toISOString(),
      move_in_end_date: offer.move_in_end_date ? offer.move_in_end_date.toISOString() : null,
      lease_duration_months: offer.lease_duration_months,
      occupant_type: offer.occupant_type,
      has_pets: offer.has_pets,
      initial_amount: offer.initial_amount.toString(),
      current_amount: offer.current_amount.toString(),
      last_actor_role: offer.last_actor_role,
      backup_queued_at: offer.backup_queued_at ? offer.backup_queued_at.toISOString() : null,
      ghost_at: offer.ghost_at ? offer.ghost_at.toISOString() : null,
      created_at: offer.created_at.toISOString(),
      updated_at: offer.updated_at.toISOString(),
      events: offer.events.map((e) => ({
        id: e.id,
        actor_role: e.actor_role,
        type: e.type,
        amount: e.amount?.toString() ?? null,
        actor_type: e.actor_type,
        on_behalf_agent_name: e.on_behalf_agent?.full_name ?? null,
        created_at: e.created_at.toISOString(),
      })),
      advisor_actions: offer.advisor_actions.map((a) => ({
        id: a.id,
        type: a.type as OfferAdvisorActionType,
        advisor_name: a.advisor?.full_name ?? null,
        note: a.note,
        created_at: a.created_at.toISOString(),
      })),
      lister_task: listerTask
        ? {
            id: listerTask.id,
            trigger: listerTask.trigger,
            attempt_count: listerTask.attempt_count,
            sla_due_at: listerTask.sla_due_at.toISOString(),
            overdue: listerTask.sla_due_at.getTime() < Date.now(),
          }
        : null,
    };
    return { data, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// §11 Call-center on-behalf offer response (Phase 4).
//
// STRUCTURALLY SEPARATE from the self-serve respond path: this action calls the
// dedicated SECURITY DEFINER RPC `respond_offer_on_behalf` (never `respond_offer`)
// through a SESSION-BOUND Supabase client, so `auth.uid()` inside the function is
// the acting agent and the RPC's own role gate (`_require_call_center_agent`)
// authorizes it — the audit trail is unambiguous by construction, not by an
// actor-type flag. The RPC writes a `call_center_on_behalf_actions` "call record"
// (agent, outcome, mandatory verbal consent) that the resulting `offer_events` row
// references. This is Phase 5's ghost-resolution (§4 outcomes 2 & 3) entry point.
//
// Sibling to recordAdvisorAction above (the advisor nudges/logs; this is the one
// place the agent actually drives the offer state on a party's behalf).
// ─────────────────────────────────────────────────────────────────────────────

// The RPC raises bare SQL codes; surface them as-is so the caller can branch, with
// a readable fallback message. Kept minimal — the RPC is the source of truth.
const ON_BEHALF_ERROR_MESSAGES: Record<string, string> = {
  not_call_center: 'You are not permitted to act on a party’s behalf.',
  not_your_offer: 'This offer is assigned to another advisor.',
  offer_not_managed: 'This offer has no assigned advisor — the on-behalf path does not apply.',
  offer_not_found: 'Offer not found.',
  offer_closed: 'This offer is no longer open.',
  not_your_turn: 'It is not this party’s turn to respond.',
  consent_required: 'A verbal-consent note is required to act on a party’s behalf.',
  invalid_call_outcome: 'Select a valid call outcome.',
  invalid_party: 'Choose which party you are acting for.',
  invalid_amount: 'Enter a valid counter amount.',
  offer_too_low: 'That counter is below the minimum allowed.',
  counter_limit_reached: 'This negotiation has reached its counter limit.',
};

const respondOnBehalfSchema = z.object({
  offerId: z.string().uuid(),
  onBehalfOf: z.enum(['tenant', 'owner']),
  action: z.enum(['accept', 'decline', 'counter']),
  callOutcome: z.enum(['reached_declined', 'reached_continuing', 'unreachable_documented']),
  // §11 verbal-consent capture — mandatory, non-empty.
  verbalConsent: z.string().trim().min(1).max(1000),
  // ETB decimal string (no-float rule); required for 'counter'.
  counterAmount: z.string().trim().optional(),
  callReference: z.string().trim().max(200).optional(),
});

export type RespondOnBehalfInput = z.input<typeof respondOnBehalfSchema>;

export async function respondToOfferOnBehalf(
  input: RespondOnBehalfInput,
): Promise<{ data: { status: string } | null; error: ReturnType<typeof appError> | null }> {
  const parsed = respondOnBehalfSchema.safeParse(input);
  if (!parsed.success) {
    return { data: null, error: appError('VALIDATION_ERROR', 'Invalid on-behalf action.') };
  }
  const { offerId, onBehalfOf, action, callOutcome, verbalConsent, counterAmount, callReference } = parsed.data;
  if (action === 'counter' && (!counterAmount || !/^\d+(\.\d{1,2})?$/.test(counterAmount))) {
    return { data: null, error: appError('VALIDATION_ERROR', 'Enter a valid counter amount.') };
  }

  const { data: { user } } = await getServerSession();
  if (!user) return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };

  // The RPC's own gate is `_require_call_center_agent` — a ROLE check, which says
  // nothing about assignment status. Acting on a party's behalf is the most
  // consequential write this surface has, so a blocked agent must not reach it.
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  // Cross-listing customer identity (Phase 2) for the offer's TENANT — never the
  // acting agent, and never the party being represented if that is the owner.
  // Resolved BEFORE the RPC because an `accept` runs
  // _attach_or_create_offer_lead, which stamps the identity onto the lead it
  // creates by lookup-only: if no identity row exists yet the stamp is silently
  // skipped. Mobile-only tenants never pass through any TypeScript path, so this
  // is the chokepoint that gives them one. Best-effort — never blocks the response.
  const offerTenant = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { tenant_id: true },
  });
  if (offerTenant) {
    await resolveCustomerIdentity({ profileId: offerTenant.tenant_id, actorId: user.id });
  }

  // auth.uid() inside the RPC must be the AGENT, not the tenant they are acting
  // for — the function records who took the action. That is exactly what the
  // session-bound Supabase client provided and what `callRpc` now provides (it
  // sets `request.jwt.claims.sub` from the caller's own session); see
  // packages/api/src/rpc.ts.
  //
  // Positional, in the function's declared order:
  // respond_offer_on_behalf(p_offer_id, p_on_behalf_of, p_action,
  //   p_counter_amount, p_call_outcome, p_verbal_consent, p_call_reference)
  const { data, error } = await callRpc<{ status: string }>('respond_offer_on_behalf', [
    { value: offerId, cast: 'uuid' },
    onBehalfOf,
    action,
    { value: counterAmount ?? null, cast: 'numeric' },
    callOutcome,
    verbalConsent,
    callReference || null,
  ]);
  if (error) {
    const code = error.message ?? '';
    return { data: null, error: appError('CONFLICT', ON_BEHALF_ERROR_MESSAGES[code] ?? 'Could not complete the on-behalf action.') };
  }

  return { data: { status: (data as { status: string }).status }, error: null };
}

// ─────────────────────────────────────────────────────────────────────────────
// §3 Path A (Phase 6) — CREATE an offer on the tenant's behalf.
//
// The fallback when a showing completes with no offer and the tenant can't/won't
// submit one in-app. Same structural guarantees as respondToOfferOnBehalf above:
// a session-bound client → auth.uid() = the agent → the RPC's own
// `_require_call_center_agent` gate authorizes it, and the RPC writes the §11 call
// record (agent, verbal consent) that the resulting offer_events row references.
// Attaches to the existing Path-A lead (p_lead_id) so no second lead forks.
// ─────────────────────────────────────────────────────────────────────────────

const SUBMIT_ON_BEHALF_ERROR_MESSAGES: Record<string, string> = {
  not_call_center: 'You are not permitted to act on a party’s behalf.',
  consent_required: 'A verbal-consent note is required to act on a party’s behalf.',
  lead_not_found: 'Lead not found.',
  lead_closed: 'This lead is already closed.',
  tenant_not_registered: 'This tenant has no registered account — an offer can’t be created on their behalf yet.',
  listing_not_available: 'This listing is no longer accepting offers.',
  invalid_amount: 'Enter a valid offer amount.',
  offer_too_low: 'That offer is below the minimum allowed.',
  invalid_occupants: 'Enter a valid occupant count.',
  invalid_move_in_date: 'Enter a valid move-in date.',
  offer_exists: 'This tenant already has a live offer on this listing.',
};

const submitOnBehalfSchema = z.object({
  leadId: z.string().uuid(),
  // ETB decimal string (no-float rule).
  amount: z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid offer amount.'),
  occupantCount: z.number().int().min(1).max(50),
  moveInDate: z.string().trim().min(1), // ISO date
  verbalConsent: z.string().trim().min(1).max(1000),
  leaseDurationMonths: z.number().int().min(1).max(120).optional(),
  occupantType: z.string().trim().optional(),
  hasPets: z.boolean().optional(),
  moveInEnd: z.string().trim().optional(),
  callReference: z.string().trim().max(200).optional(),
});

export type SubmitOfferOnBehalfInput = z.input<typeof submitOnBehalfSchema>;

export async function submitOfferOnBehalf(
  input: SubmitOfferOnBehalfInput,
): Promise<{ data: { offerId: string } | null; error: ReturnType<typeof appError> | null }> {
  const parsed = submitOnBehalfSchema.safeParse(input);
  if (!parsed.success) {
    return { data: null, error: appError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid offer.') };
  }
  const p = parsed.data;

  const { data: { user } } = await getServerSession();
  if (!user) return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };

  // Same reasoning as respondToOfferOnBehalf: the RPC gates on role, not on
  // assignment status, so a blocked agent could otherwise still create offers.
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  // Cross-listing customer identity (Phase 2) for the REPRESENTED TENANT — never
  // the acting agent. Resolved on this side of the RPC on purpose: all
  // normalization lives in TypeScript, so the SQL that later stamps the lead
  // (_attach_or_create_offer_lead) and the resolver's identity tier can do a
  // lookup-only join and never need a second normalizer to drift from this one.
  // Best-effort — a failure here must not stop the agent creating the offer.
  const leadForIdentity = await prisma.lead.findUnique({
    where: { id: p.leadId },
    select: { authenticated_prospect_id: true, prospect_contact: true, customer_identity_id: true },
  });
  if (leadForIdentity && leadForIdentity.customer_identity_id == null) {
    const identityId = await resolveCustomerIdentity({
      profileId: leadForIdentity.authenticated_prospect_id,
      phone: leadForIdentity.prospect_contact || null,
      actorId: user.id,
    });
    if (identityId) {
      await prisma.lead
        .updateMany({ where: { id: p.leadId, customer_identity_id: null }, data: { customer_identity_id: identityId } })
        .catch((e) => console.error('[submitOfferOnBehalf] identity stamp failed', e));
    }
  }

  // submit_offer_on_behalf(p_lead_id, p_amount, p_occupant_count, p_move_in_date,
  //   p_verbal_consent, p_lease_duration_months, p_occupant_type, p_has_pets,
  //   p_move_in_end, p_call_reference)
  const { data, error } = await callRpc<{ offer_id: string }>('submit_offer_on_behalf', [
    { value: p.leadId, cast: 'uuid' },
    { value: p.amount, cast: 'numeric' },
    p.occupantCount,
    { value: p.moveInDate, cast: 'date' },
    p.verbalConsent,
    p.leaseDurationMonths ?? null,
    p.occupantType || null,
    p.hasPets ?? false,
    { value: p.moveInEnd || null, cast: 'date' },
    p.callReference || null,
  ]);
  if (error) {
    const code = error.message ?? '';
    return { data: null, error: appError('CONFLICT', SUBMIT_ON_BEHALF_ERROR_MESSAGES[code] ?? 'Could not create the offer on the tenant’s behalf.') };
  }

  return { data: { offerId: (data as { offer_id: string }).offer_id }, error: null };
}
