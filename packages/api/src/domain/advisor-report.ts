/**
 * The advisor's own performance report (implementation plan Stage 3, Phase 3.3).
 *
 *
 * A personal scorecard, not a case record: self-scoped like the rest of
 * `advisor-queues.ts` (the owning advisor only — `super_admin` has oversight
 * screens, and an empty scorecard for them would read as a fault), and no
 * financial or commission figures. Advisors earn no per-deal commission
 * (`workflow_diagnosis.md` D10), so a deal appears here only as a count.
 *
 * "Contacted" means a `call` or `message` **activity the advisor logged** on the
 * requirement after it was assigned to them. Notes and owner outreach are work,
 * not contact with the customer, and an activity by intake before the hand-over
 * is not the advisor's response.
 */

import { prisma, type RequirementStatus } from '@Gezalink/database';

import { type Db } from './customers';
import { assertCouldAct, type Actor } from './permissions';
import { OPEN_STATUSES } from './requirements';

const TERMINAL_STATUSES: readonly RequirementStatus[] = ['fulfilled', 'cancelled', 'expired'];

export interface AdvisorReport {
  requirements: {
    /** Every requirement the advisor currently owns, live or finished. */
    handled: number;
    live: number;
    fulfilled: number;
    cancelled: number;
    expired: number;
    /** fulfilled / (fulfilled + cancelled + expired); 0 until one has finished. */
    fulfilmentRate: number;
  };
  responsiveness: {
    /** Requirements the advisor has made a first call or message on. */
    contacted: number;
    contactRate: number;
    /** Mean hours from assignment to that first contact; null until there is one. */
    avgHoursToFirstContact: number | null;
  };
  showings: {
    /** On my requirements, whoever ran them. */
    total: number;
    completed: number;
    interested: number;
    /** interested / completed, 0 until one has completed. */
    conversionRate: number;
    /** Completed showings **I** ran, on any requirement (executed_by = me). */
    conducted: number;
  };
  offers: {
    total: number;
    awaitingProperty: number;
    awaitingCustomer: number;
    accepted: number;
    ghost: number;
  };
  deals: {
    total: number;
    verified: number;
  };
  followUps: {
    total: number;
    completed: number;
    missed: number;
    completionRate: number;
  };
}

export function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

/**
 * Hours from each requirement's assignment to its first contact, averaged over
 * the requirements that have one. Pure.
 *
 * `assignedAt` is when the advisor received the brief; `contactTimes` are the
 * times the advisor called or messaged on it. A contact **before** assignment is
 * ignored (it was somebody else's), and a requirement with no contact after it
 * is not in the average at all rather than counted as zero.
 */
export function firstContactStats(
  assignedAt: ReadonlyMap<string, Date>,
  contactTimes: ReadonlyMap<string, readonly Date[]>,
): { contacted: number; avgHours: number | null } {
  const hours: number[] = [];
  for (const [requirementId, assigned] of assignedAt) {
    const first = (contactTimes.get(requirementId) ?? [])
      .filter((t) => t.getTime() >= assigned.getTime())
      .reduce<Date | null>((min, t) => (min === null || t < min ? t : min), null);
    if (first) hours.push((first.getTime() - assigned.getTime()) / 3_600_000);
  }
  return {
    contacted: hours.length,
    avgHours: hours.length === 0 ? null : hours.reduce((sum, h) => sum + h, 0) / hours.length,
  };
}

export async function getAdvisorReport(actor: Actor, db: Db = prisma): Promise<AdvisorReport> {
  assertCouldAct(actor, 'requirement.read');

  const mine = await db.propertyRequirement.findMany({
    where: { current_advisor_id: actor.id },
    select: { id: true, status: true, qualified_at: true, created_at: true },
  });
  const ids = mine.map((r) => r.id);

  const [events, contacts, showings, conducted, offers, deals, followUps] = await Promise.all([
    // When each brief reached me: the latest hand-over *to* me, since a brief
    // that was mine, left and came back restarts the clock.
    ids.length === 0
      ? []
      : db.requirementAdvisorEvent.findMany({
          where: { requirement_id: { in: ids }, to_advisor_id: actor.id },
          orderBy: { created_at: 'asc' },
          select: { requirement_id: true, created_at: true },
        }),
    ids.length === 0
      ? []
      : db.activity.findMany({
          where: { requirement_id: { in: ids }, actor_id: actor.id, type: { in: ['call', 'message'] } },
          select: { requirement_id: true, created_at: true },
        }),
    ids.length === 0
      ? []
      : db.showingRequest.findMany({
          where: { requirement_id: { in: ids } },
          select: { status: true, outcome: true },
        }),
    db.showingRequest.count({ where: { executed_by_id: actor.id, status: 'completed' } }),
    ids.length === 0
      ? []
      : db.offer.findMany({
          where: { requirement_id: { in: ids } },
          select: { status: true, ghost_at: true },
        }),
    ids.length === 0
      ? []
      : db.listingTransaction.findMany({
          where: { offer: { requirement_id: { in: ids } } },
          select: { verification_status: true },
        }),
    db.followUp.findMany({
      where: { assigned_to_id: actor.id },
      select: { status: true },
    }),
  ]);

  const assignedAt = new Map<string, Date>();
  for (const r of mine) assignedAt.set(r.id, r.qualified_at ?? r.created_at);
  // Ascending, so a later hand-over to the same advisor overwrites an earlier one.
  for (const e of events) assignedAt.set(e.requirement_id, e.created_at);

  const contactTimes = new Map<string, Date[]>();
  for (const c of contacts) {
    if (!c.requirement_id) continue;
    const list = contactTimes.get(c.requirement_id) ?? [];
    list.push(c.created_at);
    contactTimes.set(c.requirement_id, list);
  }
  const first = firstContactStats(assignedAt, contactTimes);

  const count = (status: RequirementStatus) => mine.filter((r) => r.status === status).length;
  const fulfilled = count('fulfilled');
  const finished = mine.filter((r) => TERMINAL_STATUSES.includes(r.status)).length;

  const completedShowings = showings.filter((s) => s.status === 'completed');
  const interested = completedShowings.filter((s) => s.outcome === 'interested').length;

  const liveOffers = offers.filter((o) => o.status === 'submitted' || o.status === 'countered');
  const completedFollowUps = followUps.filter((f) => f.status === 'completed').length;

  return {
    requirements: {
      handled: mine.length,
      live: mine.filter((r) => OPEN_STATUSES.includes(r.status)).length,
      fulfilled,
      cancelled: count('cancelled'),
      expired: count('expired'),
      fulfilmentRate: rate(fulfilled, finished),
    },
    responsiveness: {
      contacted: first.contacted,
      contactRate: rate(first.contacted, mine.length),
      avgHoursToFirstContact: first.avgHours,
    },
    showings: {
      total: showings.length,
      completed: completedShowings.length,
      interested,
      conversionRate: rate(interested, completedShowings.length),
      conducted,
    },
    offers: {
      total: offers.length,
      awaitingProperty: offers.filter((o) => o.status === 'submitted').length,
      awaitingCustomer: offers.filter((o) => o.status === 'countered' || o.status === 'draft').length,
      accepted: offers.filter((o) => o.status === 'accepted').length,
      ghost: liveOffers.filter((o) => o.ghost_at !== null).length,
    },
    deals: {
      total: deals.length,
      verified: deals.filter((d) => d.verification_status === 'verified').length,
    },
    followUps: {
      total: followUps.length,
      completed: completedFollowUps,
      missed: followUps.filter((f) => f.status === 'missed').length,
      completionRate: rate(completedFollowUps, followUps.length),
    },
  };
}
