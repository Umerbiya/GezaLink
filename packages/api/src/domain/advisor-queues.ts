/**
 * The advisor's working views (implementation plan Stage 2, Phase 2.5).
 *
 *
 *
 * ---------------------------------------------------------------------------
 * "Next action" is derived, never stored
 * ---------------------------------------------------------------------------
 * `workflow_diagnosis.md` §4 on the SLA applies to this too: a column holding
 * "what to do next" is a second source of truth that drifts the moment a
 * showing is booked from another screen. {@link deriveNextAction} is a pure
 * function of the requirement's children — its follow-ups, offers, showings,
 * shortlist and activities — evaluated at read time, so it cannot disagree with
 * the work it describes.
 *
 * One requirement has **one** next action: the most urgent thing that applies,
 * by {@link NEXT_ACTION_RANK}. The order is the order a person would chase them
 * in — a promise made to a customer, then a property side gone quiet, then a
 * customer to answer, then the visit coming up, then the groundwork:
 *
 *   1. `follow_up_due`           — a call-back is due (or overdue)
 *   2. `offer_ghost`             — an offer nobody has answered for the ghost window
 *   3. `offer_awaiting_property` — their offer is with the property side
 *   4. `offer_awaiting_customer` — a draft, or a counter, is with the customer
 *   5. `showing_upcoming`        — a visit is booked
 *   6. `needs_first_contact`     — nobody has called or messaged them
 *   7. `needs_matching`          — contacted, but nothing on the shortlist
 *   8. `monitoring`              — everything is moving; nothing to do
 *
 * `paused` is not a next action but a *status*, and is reported as `paused`
 * ahead of the ranking: nothing is derived for a brief the advisor parked.
 *
 * ---------------------------------------------------------------------------
 * Scope
 * ---------------------------------------------------------------------------
 * "Mine" means `current_advisor_id = actor.id`, applied **in the query**. These
 * are the actor's own work queues, not oversight reads, so no role but the
 * owning advisor sees a row — including `super_admin`, who has the oversight
 * screens (Stage 3.3) and would otherwise see an empty list that looks like a
 * fault. Authorization is `requirement.read`'s `couldAct`, which keeps a
 * `revoked` actor out and is the same gate every other queue uses.
 */

import {
  prisma,
  type OfferStatus,
  type RequirementListingStatus,
  type RequirementStatus,
  type ShowingStatus,
} from '@Gezalink/database';

import { type Db } from './customers';
import { DUE_NOW_MINUTES } from './follow-ups';
import { assertCouldAct, type Actor } from './permissions';
import { OPEN_STATUSES } from './requirements';

// ---------------------------------------------------------------------------
// Next action
// ---------------------------------------------------------------------------

export const NEXT_ACTIONS = [
  'follow_up_due',
  'offer_ghost',
  'offer_awaiting_property',
  'offer_awaiting_customer',
  'showing_upcoming',
  'needs_first_contact',
  'needs_matching',
  'monitoring',
] as const;

export type NextAction = (typeof NEXT_ACTIONS)[number];

/** Lower is more urgent. The array order above, as a lookup. */
export const NEXT_ACTION_RANK: Record<NextAction, number> = Object.fromEntries(
  NEXT_ACTIONS.map((a, i) => [a, i]),
) as Record<NextAction, number>;

export const NEXT_ACTION_LABELS: Record<NextAction, string> = {
  follow_up_due: 'Follow-up due',
  offer_ghost: 'Offer gone quiet',
  offer_awaiting_property: 'Offer with the property side',
  offer_awaiting_customer: 'Offer awaiting the customer',
  showing_upcoming: 'Showing upcoming',
  needs_first_contact: 'Needs first contact',
  needs_matching: 'Needs matching',
  monitoring: 'Monitoring',
};

export function isNextAction(v: unknown): v is NextAction {
  return (NEXT_ACTIONS as readonly string[]).includes(v as string);
}

/** Offer statuses that are still a negotiation. */
const LIVE_OFFER_STATUSES: readonly OfferStatus[] = ['draft', 'submitted', 'countered'];
/** Showing statuses that are still ahead of, or in the middle of, a visit. */
const LIVE_SHOWING_STATUSES: readonly ShowingStatus[] = ['requested', 'confirmed', 'in_progress'];

/** What {@link deriveNextAction} reads. Every field is a fact about the children. */
export interface NextActionFacts {
  status: RequirementStatus;
  /** Earliest open follow-up assigned to the advisor, if any. */
  nextFollowUpDueAt: Date | null;
  offers: ReadonlyArray<{ status: OfferStatus | null; ghost: boolean }>;
  showings: ReadonlyArray<{ status: ShowingStatus | null }>;
  /** Any `call` or `message` activity on the requirement, by anyone. */
  hasContact: boolean;
  /** Shortlist rows that are still in play (`suggested` / `interested`). */
  shortlistLive: number;
}

/**
 * The single most urgent thing this requirement is waiting for. Pure.
 *
 * `paused` short-circuits to `monitoring` **with the status carried alongside**
 * (the row's `status` still says `paused`): a parked brief is not "needs first
 * contact" just because nobody has called, and shouting at an advisor about a
 * brief they paused on purpose is how queues get ignored.
 */
export function deriveNextAction(f: NextActionFacts, now: Date = new Date()): NextAction {
  if (f.status === 'paused') return 'monitoring';

  const dueBy = new Date(now.getTime() + DUE_NOW_MINUTES * 60_000);
  if (f.nextFollowUpDueAt && f.nextFollowUpDueAt <= dueBy) return 'follow_up_due';

  const liveOffers = f.offers.filter((o) => o.status !== null && LIVE_OFFER_STATUSES.includes(o.status));
  // Ghost is `ghost_at IS NOT NULL`, not a status (Phase 1.5): it sits on a
  // submitted/countered offer.
  if (liveOffers.some((o) => o.ghost)) return 'offer_ghost';
  if (liveOffers.some((o) => o.status === 'submitted')) return 'offer_awaiting_property';
  if (liveOffers.some((o) => o.status === 'draft' || o.status === 'countered')) return 'offer_awaiting_customer';

  if (f.showings.some((s) => s.status !== null && LIVE_SHOWING_STATUSES.includes(s.status))) return 'showing_upcoming';

  if (!f.hasContact) return 'needs_first_contact';
  if (f.shortlistLive === 0) return 'needs_matching';
  return 'monitoring';
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface MyRequirementRow {
  id: string;
  status: RequirementStatus;
  customerId: string;
  customerName: string | null;
  /** The brief, for a one-line summary ("2BR apartment rent · Bole · up to 25,000 ETB"). */
  criteria: {
    purpose: string | null;
    propertyTypes: string[];
    subCity: string | null;
    budgetMax: string | null;
    bedroomsMin: number | null;
  };
  nextAction: NextAction;
  nextActionLabel: string;
  /** When the follow-up that made it `follow_up_due` is due, so the row can say "overdue 2d". */
  nextFollowUpDueAt: Date | null;
  shortlistLive: number;
  liveOffers: number;
  liveShowings: number;
  qualifiedAt: Date | null;
  lastActivityAt: Date;
  createdAt: Date;
}

export interface MyRequirementsFilters {
  status?: RequirementStatus;
  nextAction?: NextAction;
  /** Substring of the customer's name. */
  q?: string;
  limit?: number;
}

const ROW_CAP = 200;

const REQUIREMENT_ROW_SELECT = {
  id: true,
  status: true,
  customer_id: true,
  qualified_at: true,
  last_activity_at: true,
  created_at: true,
  purpose: true,
  property_types: true,
  budget_max: true,
  bedrooms_min: true,
  primary_sub_city: { select: { name: true } },
  customer: { select: { full_name: true } },
  listings: { select: { status: true } },
  offers: { select: { status: true, ghost_at: true } },
  showings: { select: { status: true } },
} as const;

/**
 * Load the actor's live requirements and derive each one's next action.
 *
 * Two reads, not one with a join per concern: the requirements with their
 * children (bounded by one advisor's caseload), then the advisor's own open
 * follow-ups and the first-contact activities as two small `IN (...)` queries.
 * Folding those into the first read would have meant a nested filter per child
 * that Prisma turns into a correlated subquery per row.
 */
async function loadMine(
  actor: Actor,
  statuses: readonly RequirementStatus[],
  now: Date,
  db: Db,
): Promise<MyRequirementRow[]> {
  const reqs = await db.propertyRequirement.findMany({
    where: { current_advisor_id: actor.id, status: { in: [...statuses] } },
    orderBy: { created_at: 'asc' },
    take: ROW_CAP,
    select: REQUIREMENT_ROW_SELECT,
  });
  if (reqs.length === 0) return [];
  const ids = reqs.map((r) => r.id);

  const [followUps, contacted] = await Promise.all([
    db.followUp.findMany({
      where: { requirement_id: { in: ids }, assigned_to_id: actor.id, status: 'scheduled' },
      orderBy: { due_at: 'asc' },
      select: { requirement_id: true, due_at: true },
    }),
    db.activity.findMany({
      where: { requirement_id: { in: ids }, type: { in: ['call', 'message'] } },
      distinct: ['requirement_id'],
      select: { requirement_id: true },
    }),
  ]);

  // Soonest first, so the first one seen per requirement is the earliest.
  const nextDue = new Map<string, Date>();
  for (const f of followUps) {
    if (f.requirement_id && !nextDue.has(f.requirement_id)) nextDue.set(f.requirement_id, f.due_at);
  }
  const hasContact = new Set(contacted.map((c) => c.requirement_id));

  return reqs.map((r): MyRequirementRow => {
    const shortlistLive = r.listings.filter(
      (l: { status: RequirementListingStatus }) => l.status === 'suggested' || l.status === 'interested',
    ).length;
    const offers = r.offers.map((o) => ({ status: o.status, ghost: o.ghost_at !== null }));
    const showings = r.showings.map((s) => ({ status: s.status }));
    const nextFollowUpDueAt = nextDue.get(r.id) ?? null;

    const nextAction = deriveNextAction(
      {
        status: r.status,
        nextFollowUpDueAt,
        offers,
        showings,
        hasContact: hasContact.has(r.id),
        shortlistLive,
      },
      now,
    );

    return {
      id: r.id,
      status: r.status,
      customerId: r.customer_id,
      customerName: r.customer.full_name,
      criteria: {
        purpose: r.purpose,
        propertyTypes: r.property_types,
        subCity: r.primary_sub_city?.name ?? null,
        budgetMax: r.budget_max?.toString() ?? null,
        bedroomsMin: r.bedrooms_min,
      },
      nextAction,
      nextActionLabel: NEXT_ACTION_LABELS[nextAction],
      nextFollowUpDueAt,
      shortlistLive,
      liveOffers: offers.filter((o) => o.status !== null && LIVE_OFFER_STATUSES.includes(o.status)).length,
      liveShowings: showings.filter((s) => s.status !== null && LIVE_SHOWING_STATUSES.includes(s.status)).length,
      qualifiedAt: r.qualified_at,
      lastActivityAt: r.last_activity_at,
      createdAt: r.created_at,
    };
  });
}

/** Most urgent first; within a rank, the brief that has waited longest. */
function byUrgency(a: MyRequirementRow, b: MyRequirementRow): number {
  const rank = NEXT_ACTION_RANK[a.nextAction] - NEXT_ACTION_RANK[b.nextAction];
  if (rank !== 0) return rank;
  return (a.qualifiedAt ?? a.createdAt).getTime() - (b.qualifiedAt ?? b.createdAt).getTime();
}

/**
 */
export async function getMyRequirements(
  actor: Actor,
  filters: MyRequirementsFilters = {},
  opts: { now?: Date } = {},
  db: Db = prisma,
): Promise<MyRequirementRow[]> {
  assertCouldAct(actor, 'requirement.read');
  const now = opts.now ?? new Date();

  const statuses = filters.status ? OPEN_STATUSES.filter((s) => s === filters.status) : OPEN_STATUSES;
  let rows = await loadMine(actor, statuses, now, db);

  if (filters.nextAction) rows = rows.filter((r) => r.nextAction === filters.nextAction);
  const q = filters.q?.trim().toLowerCase();
  if (q) rows = rows.filter((r) => r.customerName?.toLowerCase().includes(q));

  rows.sort(byUrgency);
  const limit = Math.min(Math.max(filters.limit ?? ROW_CAP, 1), ROW_CAP);
  return rows.slice(0, limit);
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

/** A showing on the advisor's dashboard. `executor` is who will physically run it. */
export interface DashboardShowing {
  id: string;
  requirementId: string | null;
  customerName: string | null;
  listingTitle: string;
  scheduledAt: Date | null;
  status: ShowingStatus | null;
  executor: { id: string; name: string } | null;
}

export interface OfferNeedingAction {
  id: string;
  requirementId: string;
  customerName: string | null;
  listingTitle: string;
  status: OfferStatus | null;
  ghost: boolean;
  /** Why it is here. `draft` is waiting on the customer to confirm it. */
  reason: 'ghost' | 'draft';
  updatedAt: Date;
}

export interface AdvisorDashboardCards {
  /** Live requirements the advisor owns. */
  live: number;
  /** One count per next action, every key present. */
  byNextAction: Record<NextAction, number>;
  paused: number;
  /** Showings where **I** am the executor, today or already started. */
  showingsConducting: number;
  /** Showings on my requirements that someone else will run, today or later. */
  showingsDelegated: number;
  offersNeedingAction: number;
  /** Open follow-ups due within the due-now window or already overdue. */
  followUpsDue: number;
}

export interface AdvisorDashboard {
  cards: AdvisorDashboardCards;
  /** Everything that needs a person, most urgent first — `monitoring` excluded. */
  requirements: MyRequirementRow[];
  showingsConducting: DashboardShowing[];
  showingsDelegated: DashboardShowing[];
  offersNeedingAction: OfferNeedingAction[];
}

function dayBounds(now: Date): { start: Date; end: Date } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

const DASHBOARD_SHOWING_SELECT = {
  id: true,
  requirement_id: true,
  scheduled_at: true,
  status: true,
  listing: { select: { title: true } },
  customer: { select: { full_name: true } },
  executor: { select: { id: true, full_name: true } },
} as const;

/**
 * The advisor's landing page: my live requirements by next action, the showings
 * I will run and the ones I handed to someone else, and the offers that need me.
 *
 * `requirements` omits `monitoring` ones (and with them every `paused` brief) — a
 * list that includes everything nothing is wrong with buries what is. Live ones
 * are still **counted** in `cards.byNextAction`, paused ones in `cards.paused`,
 * and `getMyRequirements` returns them all.
 *
 * Two showing lists, because they answer two different questions (D6 — the
 * advisor can book **and** execute, and owning a brief is not executing a visit):
 *
 *  - `showingsConducting` — **executor = me**, on any requirement. Today's, plus
 *    one already `in_progress`. It does not depend on owning any requirement: a
 *    cover advisor with an empty caseload still has visits to run.
 *  - `showingsDelegated` — on **my** requirements, executor someone else, from
 *    today on. Ownership stays with me, so I still need to see them happen.
 */
export async function getAdvisorDashboard(
  actor: Actor,
  opts: { now?: Date } = {},
  db: Db = prisma,
): Promise<AdvisorDashboard> {
  assertCouldAct(actor, 'requirement.read');
  const now = opts.now ?? new Date();
  const { start, end } = dayBounds(now);

  const rows = await loadMine(actor, OPEN_STATUSES, now, db);
  const ids = rows.map((r) => r.id);
  const nameOf = new Map(rows.map((r) => [r.id, r.customerName]));

  const byNextAction = Object.fromEntries(NEXT_ACTIONS.map((a) => [a, 0])) as Record<NextAction, number>;
  for (const r of rows) {
    // A paused brief is `monitoring` by derivation but is counted on its own so
    // the two cards do not add up to more than `live`.
    if (r.status !== 'paused') byNextAction[r.nextAction] += 1;
  }

  const conductingQuery = db.showingRequest.findMany({
    where: {
      executor_id: actor.id,
      OR: [
        { status: 'in_progress' },
        { status: { in: ['requested', 'confirmed'] }, scheduled_at: { gte: start, lte: end } },
      ],
    },
    orderBy: { scheduled_at: 'asc' },
    select: DASHBOARD_SHOWING_SELECT,
  });

  const [conducting, delegated, offers, followUpsDue] = await Promise.all([
    conductingQuery,
    ids.length === 0
      ? Promise.resolve([])
      : db.showingRequest.findMany({
          where: {
            requirement_id: { in: ids },
            status: { in: [...LIVE_SHOWING_STATUSES] },
            scheduled_at: { gte: start },
            OR: [{ executor_id: null }, { executor_id: { not: actor.id } }],
          },
          orderBy: { scheduled_at: 'asc' },
          take: ROW_CAP,
          select: DASHBOARD_SHOWING_SELECT,
        }),
    ids.length === 0
      ? Promise.resolve([])
      : db.offer.findMany({
          where: {
            requirement_id: { in: ids },
            status: { in: [...LIVE_OFFER_STATUSES] },
            OR: [{ ghost_at: { not: null } }, { status: 'draft' }],
          },
          orderBy: { updated_at: 'asc' },
          select: {
            id: true,
            requirement_id: true,
            status: true,
            ghost_at: true,
            updated_at: true,
            listing: { select: { title: true } },
          },
        }),
    ids.length === 0
      ? Promise.resolve(0)
      : db.followUp.count({
          where: {
            assigned_to_id: actor.id,
            status: 'scheduled',
            requirement_id: { in: ids },
            due_at: { lte: new Date(now.getTime() + DUE_NOW_MINUTES * 60_000) },
          },
        }),
  ]);

  const offersNeedingAction: OfferNeedingAction[] = offers.map((o) => ({
    id: o.id,
    requirementId: o.requirement_id as string,
    customerName: nameOf.get(o.requirement_id as string) ?? null,
    listingTitle: o.listing.title,
    status: o.status,
    ghost: o.ghost_at !== null,
    reason: o.ghost_at !== null ? 'ghost' : 'draft',
    updatedAt: o.updated_at,
  }));

  type ShowingRecord = (typeof conducting)[number];
  const toShowing = (s: ShowingRecord): DashboardShowing => ({
    id: s.id,
    requirementId: s.requirement_id,
    customerName: s.customer?.full_name ?? (s.requirement_id ? nameOf.get(s.requirement_id) ?? null : null),
    listingTitle: s.listing.title,
    scheduledAt: s.scheduled_at,
    status: s.status,
    executor: s.executor ? { id: s.executor.id, name: s.executor.full_name } : null,
  });
  const showingsConducting = conducting.map(toShowing);
  const showingsDelegated = delegated.map(toShowing);

  return {
    cards: {
      live: rows.length,
      byNextAction,
      paused: rows.filter((r) => r.status === 'paused').length,
      showingsConducting: showingsConducting.length,
      showingsDelegated: showingsDelegated.length,
      offersNeedingAction: offersNeedingAction.length,
      followUpsDue,
    },
    requirements: rows.filter((r) => r.nextAction !== 'monitoring').sort(byUrgency),
    showingsConducting,
    showingsDelegated,
    offersNeedingAction,
  };
}
