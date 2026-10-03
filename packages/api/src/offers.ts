'use server';
import { z } from 'zod';
import { prisma, Prisma } from '@Gezalink/database';
import { appError, err } from './errors';
import { getMyProfile } from './profile';
import { assertActiveAssignment } from './session-security';
import { OFFER_WARNING_HOURS, OFFER_BREACH_HOURS } from './call-center-sla';
import { resolveActor } from './domain/actor';
import { domainFailure, toAppError } from './domain/errors';
import { getActivityTimeline, logActivity, nudgePropertySide, type ActivityRow } from './domain/activities';
import {
  offerFacts,
  offerIsLive,
  respondOnBehalf,
  submitOnBehalf,
  type RespondOnBehalfInput as DomainRespondOnBehalfInput,
} from './domain/offers';

// Sentinel that matches no row, so an admin with no resolvable assignment sees
// nothing rather than everything (same pattern as listing-reports.ts).
const NO_MATCH_UUID = '00000000-0000-0000-0000-000000000000';

// Read-only admin view of tenant offers ("Send Offer") on a listing. Writes all
// happen from the mobile app via SECURITY DEFINER RPCs; the portal only surfaces
// the negotiation thread for oversight on the listing-detail page.
//
// PHASE 2.7: this module is on its way out. `domain/offers.ts` is the new home of
// the offers queue, the offer detail and every write; what is left here is the
// legacy-shaped READS that /admin/call-center/offers, /admin/advisor/offers/[id]
// and the listing page still render (Stage 3.2 / 3.3 / 3.5 replace them), and four
// legacy-signature WRITE wrappers (`recordAdvisorAction`, `getOfferAdvisorActions`,
// `respondToOfferOnBehalf`, `submitOfferOnBehalf`) that now delegate to the
// domain so the screens keep compiling. The offer's advisor is read from the
// REQUIREMENT's current advisor; `offers.assigned_advisor_id` is only a fallback
// for a row that has no requirement yet (pre-backfill).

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
 * Which offers an advisor-surface actor may see, as one `where`. The offer's advisor
 * is the REQUIREMENT's current advisor (Phase 2.7), so a reassignment moves the
 * offer with it; `assigned_advisor_id` only answers for a row with no requirement
 * yet. NO_MATCH_UUID keeps an admin whose own assignment can't be resolved seeing
 * nothing rather than everything.
 */
async function advisorOfferScope(actor: { id: string; role: string }): Promise<Prisma.OfferWhereInput> {
  const viaRequirement = (advisor: Prisma.ProfileWhereInput): Prisma.OfferWhereInput => ({
    OR: [
      { requirement: { current_advisor: advisor } },
      { requirement_id: null, assigned_advisor: advisor },
    ],
  });
  if (actor.role === 'super_admin') {
    return {
      OR: [
        { requirement: { current_advisor_id: { not: null } } },
        { requirement_id: null, assigned_advisor_id: { not: null } },
      ],
    };
  }
  if (actor.role === 'city_admin') {
    const cityAdmin = await prisma.cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    return viaRequirement({
      advisor: { assigned_sub_city: { city_id: cityAdmin?.assigned_city_id ?? NO_MATCH_UUID } },
    });
  }
  if (actor.role === 'subcity_admin') {
    const subcityAdmin = await prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city_id: true },
    });
    return viaRequirement({
      advisor: { assigned_sub_city_id: subcityAdmin?.assigned_sub_city_id ?? NO_MATCH_UUID },
    });
  }
  return viaRequirement({ id: actor.id });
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

  const scope = await advisorOfferScope(actor);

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
        customer: { select: { full_name: true } },
        assigned_advisor: { select: { full_name: true } },
        requirement: { select: { current_advisor: { select: { full_name: true } } } },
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
        tenant_name: o.customer?.full_name ?? o.tenant.full_name,
        advisor_name: o.requirement?.current_advisor?.full_name ?? o.assigned_advisor?.full_name ?? null,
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
// Advisor actions on a managed offer — legacy-signature wrappers (Phase 2.7).
//
// `offer_advisor_actions` is no longer written. What an advisor does about an offer
// is an ACTIVITY now (`logActivity` with `owner_outreach` / `note`) or a nudge
// (`nudgePropertySide`), and the history is `getActivityTimeline({ kind: 'offer' })`
// — all in `domain/activities.ts`. These three exports keep the two screens that
// still import them compiling until Stage 3.3 swaps them for the domain actions
// (`actions/advisor.ts`); the return shape is the legacy one.
//
// Still true, and now enforced by the matrix instead of a role list: the advisor
// nudges and chases, the property side decides. Nothing here touches the offer's
// status or the negotiation thread.
// ─────────────────────────────────────────────────────────────────────────────

export type OfferAdvisorActionType = 'owner_outreach_logged' | 'owner_nudged' | 'note';

export interface OfferAdvisorActionView {
  id: string;
  type: OfferAdvisorActionType;
  advisor_name: string | null;
  note: string | null;
  created_at: string;
}

/** The legacy action type an activity reads as. A nudge is an outbound outreach whose body says so. */
function legacyActionType(a: { type: string; direction: string | null; body: string | null }): OfferAdvisorActionType {
  if (a.type === 'owner_outreach') {
    return a.direction === 'outbound' && a.body?.startsWith('Nudged') ? 'owner_nudged' : 'owner_outreach_logged';
  }
  return 'note';
}

function activityAsAdvisorAction(a: ActivityRow): OfferAdvisorActionView {
  return {
    id: a.id,
    type: legacyActionType(a),
    advisor_name: a.actor?.full_name ?? null,
    note: a.body,
    created_at: a.createdAt.toISOString(),
  };
}

/** The action log for one managed offer, newest first — the offer's activities. */
export async function getOfferAdvisorActions(
  offerId: string
): Promise<{ data: OfferAdvisorActionView[] | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  try {
    const rows = await getActivityTimeline({ kind: 'offer', offerId }, actor, {});
    const data = rows
      .filter((r) => r.type === 'owner_outreach' || r.type === 'note')
      .map(activityAsAdvisorAction);
    return { data, error: null };
  } catch (e) {
    const failed = domainFailure(e, 'getOfferAdvisorActions');
    return { data: null, error: failed.error };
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
 * Record an advisor action on a managed offer: a nudge drops an in-app notification
 * on the property side (rate-limited), an outreach or a note is an activity on the
 * offer. Refuses a blocked advisor — "excluded from new work" has to mean something.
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

  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  try {
    if (type === 'owner_nudged') {
      const nudge = await nudgePropertySide(offerId, actor, { note });
      return { data: activityAsAdvisorAction(nudge.activity), error: null };
    }
    const facts = await offerFacts(prisma, offerId);
    // Outreach and notes only make sense while there is a chase to run: the property
    // side's turn, the customer's, or gone quiet. A finished offer has nobody to chase.
    if (!offerIsLive(facts)) {
      return { data: null, error: appError('CONFLICT', 'This offer is no longer active.') };
    }
    const row = await logActivity(
      {
        type: type === 'note' ? 'note' : 'owner_outreach',
        direction: type === 'note' ? null : 'outbound',
        body: note ?? (type === 'owner_outreach_logged' ? 'Reached out to the property side.' : null),
        offerId,
        requirementId: facts.requirementId,
        customerId: facts.customerId,
        listingId: facts.listingId,
      },
      actor
    );
    return { data: activityAsAdvisorAction(row), error: null };
  } catch (e) {
    const failed = domainFailure(e, 'recordAdvisorAction');
    return { data: null, error: failed.error };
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

  // Same scope as getAdvisorOfferQueue above.
  const scope = await advisorOfferScope(actor);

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
        customer: { select: { full_name: true } },
        assigned_advisor: { select: { full_name: true } },
        requirement: { select: { current_advisor: { select: { full_name: true } } } },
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
    const offerActivities = await prisma.activity.findMany({
      where: { offer_id: offer.id, type: { in: ['owner_outreach', 'note'] } },
      orderBy: { created_at: 'desc' },
      take: 100,
      select: { id: true, type: true, direction: true, body: true, created_at: true, actor: { select: { full_name: true } } },
    });
    const listerTask = await prisma.listerVerificationTask.findFirst({
      where: { offer_id: offer.id, status: 'open' },
      select: { id: true, trigger: true, attempt_count: true, sla_due_at: true },
    });

    const data: AdvisorOfferDetailView = {
      id: offer.id,
      status: offer.status,
      tenant_name: offer.customer?.full_name ?? offer.tenant.full_name,
      advisor_name: offer.requirement?.current_advisor?.full_name ?? offer.assigned_advisor?.full_name ?? null,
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
      // The legacy action log (history) and, since Phase 2.7, the offer's own
      // activities — which is where an advisor's outreach and notes go now.
      advisor_actions: [
        ...offer.advisor_actions.map((a) => ({
          id: a.id,
          type: a.type as OfferAdvisorActionType,
          advisor_name: a.advisor?.full_name ?? null,
          note: a.note,
          created_at: a.created_at.toISOString(),
        })),
        ...offerActivities.map((a) => ({
          id: a.id,
          type: legacyActionType(a),
          advisor_name: a.actor?.full_name ?? null,
          note: a.body,
          created_at: a.created_at.toISOString(),
        })),
      ].sort((a, b) => b.created_at.localeCompare(a.created_at)),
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
// On-behalf offer writes — legacy-signature wrappers (Phase 2.7).
//
// Both delegate to `domain/offers.ts`, which calls the same RPCs through
// `callRpcAs(actor)` so `auth.uid()` is the acting staff member and SQL authorizes
// again (`respond_offer_on_behalf`: the current advisor for the customer, intake /
// SubCity Admin / super_admin for the property side, NEVER the advisor — D4).
// The authorization that used to live here — `_require_call_center_agent`, a role
// check blind to assignment status — is gone; so is the customer-identity
// resolution, because an offer is keyed by the customer now.
// ─────────────────────────────────────────────────────────────────────────────

// Friendly copy for the bare codes the SQL raises. The code itself is API and is
// never rewritten; this only chooses what the screen says.
const ON_BEHALF_ERROR_MESSAGES: Record<string, string> = {
  forbidden: 'You are not permitted to act on a party’s behalf.',
  advisor_cannot_act_for_property_side:
    'An advisor represents the customer and cannot answer for the property side. Ask an intake agent or a SubCity Admin.',
  not_your_offer: 'This offer belongs to another advisor’s requirement.',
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

const SUBMIT_ON_BEHALF_ERROR_MESSAGES: Record<string, string> = {
  forbidden: 'Only the customer’s current advisor can create an offer on their behalf.',
  consent_required: 'A verbal-consent note is required to act on a party’s behalf.',
  requirement_not_found: 'This lead has not been migrated to a requirement yet.',
  requirement_not_active: 'This requirement is not active, so an offer cannot be created on its behalf.',
  customer_not_registered: 'This customer has no registered account — an offer can’t be created on their behalf yet.',
  listing_not_available: 'This listing is no longer accepting offers.',
  invalid_amount: 'Enter a valid offer amount.',
  offer_too_low: 'That offer is below the minimum allowed.',
  invalid_occupants: 'Enter a valid occupant count.',
  invalid_move_in_date: 'Enter a valid move-in date.',
  offer_exists: 'This customer already has a live offer on this listing.',
};

/** The domain's AppError, with the screen's friendly copy where there is some. */
function withCopy(e: unknown, context: string, copy: Record<string, string>): ReturnType<typeof appError> {
  const mapped = toAppError(e, context);
  return copy[mapped.message] ? { ...mapped, message: copy[mapped.message] } : mapped;
}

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
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  // Acting on a party's behalf is the most consequential write this surface has,
  // so a blocked actor must not reach it.
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  try {
    const res = await respondOnBehalf(parsed.data as DomainRespondOnBehalfInput, actor);
    return { data: { status: res.status }, error: null };
  } catch (e) {
    return { data: null, error: withCopy(e, 'respondToOfferOnBehalf', ON_BEHALF_ERROR_MESSAGES) };
  }
}

// §3 Path A — CREATE an offer on the customer's behalf. The screen that calls this
// (`OfferOnBehalfPanel`, inside the lead workflow) still addresses a LEAD; the
// domain addresses a requirement and a listing, so the lead is mapped through
// `legacy_record_map` (written by the Phase 1.8 backfill). A lead the backfill has
// not reached has no requirement to attach to: `requirement_not_found`.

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

  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  try {
    const lead = await prisma.lead.findUnique({ where: { id: p.leadId }, select: { listing_id: true } });
    const mapped = await prisma.legacyRecordMap.findFirst({
      where: { source_table: 'leads', source_id: p.leadId, target_table: 'property_requirements', relation: 'requirement' },
      select: { target_id: true },
    });
    if (!lead) return { data: null, error: appError('NOT_FOUND', 'Lead not found.') };
    if (!mapped?.target_id) {
      return { data: null, error: withCopy(new Error('requirement_not_found'), 'submitOfferOnBehalf', SUBMIT_ON_BEHALF_ERROR_MESSAGES) };
    }
    const res = await submitOnBehalf(
      {
        requirementId: mapped.target_id,
        listingId: lead.listing_id,
        amount: p.amount,
        occupantCount: p.occupantCount,
        moveInDate: p.moveInDate,
        moveInEnd: p.moveInEnd || null,
        leaseDurationMonths: p.leaseDurationMonths ?? null,
        occupantType: p.occupantType || null,
        hasPets: p.hasPets ?? false,
        verbalConsent: p.verbalConsent,
        callReference: p.callReference || null,
      },
      actor,
    );
    return { data: { offerId: res.offerId }, error: null };
  } catch (e) {
    return { data: null, error: withCopy(e, 'submitOfferOnBehalf', SUBMIT_ON_BEHALF_ERROR_MESSAGES) };
  }
}
