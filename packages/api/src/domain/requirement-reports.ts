/**
 * The two workflow reports (implementation plan Stage 3, Phase 3.6): the
 * **requirements funnel** that replaces `getLeadsFunnelReport`, and the **intake
 * performance** report that replaces `getCallCenterReport`.
 *
 * ---------------------------------------------------------------------------
 * What changed in the question
 * ---------------------------------------------------------------------------
 * The lead funnel counted *rows of five different tables* (contact attempts,
 * leads, showings, transactions) as if they were one cohort, so a step could
 * exceed the one before it. This one is a **cohort**: the requirements created in
 * the range, and every later step is "of those, how many also …". Each step
 * narrows the one before, so the funnel is monotone by construction and a
 * conversion above 100% cannot be printed.
 *
 * | Step | Of the cohort, those that … |
 * |---|---|
 * | Created | exist (`created_at` in range, in scope) |
 * | Qualified | intake stamped `qualified_at` |
 * | Active | reached an advisor (`current_advisor_id`, or a `requirement_advisor_events` row) |
 * | Showing | have a showing that was not cancelled |
 * | Offer | have an offer that left draft |
 * | Accepted | have an offer that was accepted (and may since have fallen through), or are fulfilled |
 * | Fulfilled | are `fulfilled` |
 *
 * Exits — `cancelled` and `expired`, by reason — are reported beside it, not as a
 * step: they are where the cohort *left*, and a requirement can leave from any
 * step.
 *
 * ---------------------------------------------------------------------------
 * Who sees what
 * ---------------------------------------------------------------------------
 * Both are management reports (route rules: `super_admin`, `city_admin`). The
 * intake report additionally admits `intake_agent` for **their own** numbers — a
 * self-scoped agent gets only rows they handled or opened, never a team
 * comparison and never the backlog, which is the team's. Scope is applied inside
 * the query (`requirementScopeWhere` / `inquiryScopeWhere`), so a `city_admin`'s
 * city filter can narrow their scope but never widen it.
 *
 * Every figure is derived from rows: nothing is stored, so a report can never
 * disagree with the screens it summarizes (`workflow_diagnosis.md` §4).
 */

import { prisma, type Prisma, type RequirementStatus } from '@Gezalink/database';

import { type Db } from './customers';
import { DomainError } from './errors';
import { inquiryScopeWhere, requirementScopeWhere } from './intake-queues';
import { assertCouldAct, type Actor } from './permissions';

const MINUTE_MS = 60_000;
/** A bounded fetch to average a timestamp difference Prisma cannot aggregate. */
const TIMING_CAP = 5000;

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

export interface ReportFilters {
  cityId?: string | null;
  /** ISO date (`YYYY-MM-DD`), inclusive. */
  dateFrom?: string | null;
  /** ISO date, inclusive — the whole day. */
  dateTo?: string | null;
}

/** `[from, to]` as a Prisma date filter, or undefined for "all time". Pure. */
export function dateRangeOf(from?: string | null, to?: string | null): { gte?: Date; lte?: Date } | undefined {
  const lo = from ? new Date(from) : null;
  const hi = to ? new Date(to) : null;
  if ((lo && Number.isNaN(lo.getTime())) || (hi && Number.isNaN(hi.getTime()))) {
    throw new DomainError('invalid_input', { detail: 'dateFrom / dateTo must be ISO dates' });
  }
  if (hi) hi.setHours(23, 59, 59, 999);
  if (!lo && !hi) return undefined;
  return { ...(lo ? { gte: lo } : {}), ...(hi ? { lte: hi } : {}) };
}

/** `numerator / denominator`, 0 when there is nothing to divide by. */
export function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function assertManagement(actor: Actor): void {
  assertCouldAct(actor, 'requirement.read');
  if (actor.role !== 'super_admin' && actor.role !== 'city_admin') {
    throw new DomainError('forbidden', { detail: 'reports are for super_admin and city_admin' });
  }
}

/** The city filter an actor's scope allows: their own cities always, a super_admin's choice otherwise. */
function cityFilter(requested?: string | null): Prisma.PropertyRequirementWhereInput {
  return requested ? { city_id: requested } : {};
}

// ---------------------------------------------------------------------------
// Requirements funnel
// ---------------------------------------------------------------------------

export const FUNNEL_STEPS = [
  'created',
  'qualified',
  'active',
  'showing',
  'offer',
  'accepted',
  'fulfilled',
] as const;
export type FunnelStepKey = (typeof FUNNEL_STEPS)[number];

export const FUNNEL_LABELS: Record<FunnelStepKey, string> = {
  created: 'Created',
  qualified: 'Qualified',
  active: 'Active (with an advisor)',
  showing: 'Showing booked',
  offer: 'Offer made',
  accepted: 'Offer accepted',
  fulfilled: 'Fulfilled',
};

export interface RequirementFunnelStep {
  key: FunnelStepKey;
  label: string;
  count: number;
  /** % of the previous step (0–100, one decimal); null for the first. */
  conversionFromPrev: number | null;
  /** % of the cohort (0–100, one decimal). */
  shareOfCohort: number;
}

export interface FunnelExit {
  status: 'cancelled' | 'expired';
  /** `null` is an expiry (or a legacy row) with no recorded reason. */
  reason: string | null;
  count: number;
}

export interface RequirementFunnel {
  steps: RequirementFunnelStep[];
  exits: FunnelExit[];
  /** Cohort members still open (`new`/`qualifying`/`active`/`paused`). */
  stillOpen: number;
}

/** The conditions a cohort member must meet to reach each step, cumulative from the step before. */
export function funnelConditions(): Record<FunnelStepKey, Prisma.PropertyRequirementWhereInput> {
  const qualified: Prisma.PropertyRequirementWhereInput = { qualified_at: { not: null } };
  const active: Prisma.PropertyRequirementWhereInput = {
    OR: [{ current_advisor_id: { not: null } }, { advisor_events: { some: {} } }],
  };
  const showing: Prisma.PropertyRequirementWhereInput = {
    showings: { some: { status_v2: { not: 'cancelled' } } },
  };
  const offer: Prisma.PropertyRequirementWhereInput = {
    offers: { some: { status_v2: { notIn: ['draft'] } } },
  };
  const accepted: Prisma.PropertyRequirementWhereInput = {
    OR: [{ offers: { some: { status_v2: { in: ['accepted', 'fell_through'] } } } }, { status: 'fulfilled' }],
  };
  const fulfilled: Prisma.PropertyRequirementWhereInput = { status: 'fulfilled' };
  return { created: {}, qualified, active, showing, offer, accepted, fulfilled };
}

export function buildFunnelSteps(counts: Record<FunnelStepKey, number>): RequirementFunnelStep[] {
  const cohort = counts.created;
  return FUNNEL_STEPS.map((key, i) => {
    const prev = i > 0 ? counts[FUNNEL_STEPS[i - 1]] : null;
    const pct = (n: number, d: number) => Math.round(rate(n, d) * 1000) / 10;
    return {
      key,
      label: FUNNEL_LABELS[key],
      count: counts[key],
      conversionFromPrev: prev === null ? null : pct(counts[key], prev),
      shareOfCohort: pct(counts[key], cohort),
    };
  });
}

export async function getRequirementsFunnel(
  actor: Actor,
  filters: ReportFilters = {},
  db: Db = prisma,
): Promise<RequirementFunnel> {
  assertManagement(actor);
  const created = dateRangeOf(filters.dateFrom, filters.dateTo);
  const cohort: Prisma.PropertyRequirementWhereInput = {
    AND: [requirementScopeWhere(actor), cityFilter(filters.cityId), created ? { created_at: created } : {}],
  };

  const conditions = funnelConditions();
  // Cumulative: step N = cohort AND every condition up to and including N.
  const counts = {} as Record<FunnelStepKey, number>;
  const cumulative: Prisma.PropertyRequirementWhereInput[] = [];
  const countsList = await Promise.all(
    FUNNEL_STEPS.map((key, i) => {
      cumulative.length = 0;
      for (let j = 0; j <= i; j += 1) cumulative.push(conditions[FUNNEL_STEPS[j]]);
      return db.propertyRequirement.count({ where: { AND: [cohort, ...cumulative] } });
    }),
  );
  FUNNEL_STEPS.forEach((key, i) => {
    counts[key] = countsList[i];
  });

  const [exitRows, stillOpen] = await Promise.all([
    db.propertyRequirement.groupBy({
      by: ['status', 'close_reason'],
      where: { AND: [cohort, { status: { in: ['cancelled', 'expired'] } }] },
      _count: { _all: true },
    }),
    db.propertyRequirement.count({
      where: { AND: [cohort, { status: { in: ['new', 'qualifying', 'active', 'paused'] satisfies RequirementStatus[] } }] },
    }),
  ]);

  return {
    steps: buildFunnelSteps(counts),
    exits: exitRows
      .map((r) => ({ status: r.status as 'cancelled' | 'expired', reason: r.close_reason as string | null, count: r._count._all }))
      .sort((a, b) => b.count - a.count),
    stillOpen,
  };
}

// ---------------------------------------------------------------------------
// Intake performance
// ---------------------------------------------------------------------------

export interface IntakeAgentRow {
  agentId: string;
  agentName: string;
  handled: number;
  linked: number;
  unreachable: number;
  spam: number;
  /** unreachable / handled. */
  unreachableRate: number;
  /** Mean minutes from the inquiry arriving to this agent handling it; null until one. */
  avgHandleMinutes: number | null;
  /** Requirements this agent opened in range. */
  opened: number;
  /** …of those, the ones that have been qualified. */
  qualified: number;
  /** qualified / opened. */
  qualificationRate: number;
}

export interface IntakeReport {
  totals: {
    /** Inquiries that arrived in range. */
    received: number;
    /** Handled by a person. */
    handled: number;
    /** Closed by the system with no person (auto-linked, expired). */
    systemClosed: number;
    /** Still waiting. */
    open: number;
    linked: number;
    unreachable: number;
    spam: number;
    unreachableRate: number;
  };
  avgHandleMinutes: number | null;
  /** Requirements created in range, and how many were qualified. */
  requirements: { created: number; qualified: number; qualificationRate: number };
  perAgent: IntakeAgentRow[];
  /** True for an `intake_agent`: `perAgent` is only them and `backlog` is null. */
  selfScoped: boolean;
  /** Right now, not date-scoped. Null for a self-scoped agent — the backlog is the team's. */
  backlog: { openInquiries: number; awaitingQualification: number; awaitingAdvisor: number } | null;
}

interface IntakeScope {
  inquiry: Prisma.InquiryWhereInput;
  requirement: Prisma.PropertyRequirementWhereInput;
  selfOnly: boolean;
}

function intakeScope(actor: Actor, cityId?: string | null): IntakeScope {
  const isIntake = actor.role === 'intake_agent';
  if (isIntake) {
    // Their own work only. The city scope still applies underneath, so a stale
    // assignment cannot surface a city they no longer cover.
    return {
      inquiry: { AND: [inquiryScopeWhere(actor), { handled_by_id: actor.id }] },
      requirement: { AND: [requirementScopeWhere(actor), { created_by_id: actor.id }] },
      selfOnly: true,
    };
  }
  if (actor.role !== 'super_admin' && actor.role !== 'city_admin') {
    throw new DomainError('forbidden', { detail: 'the intake report is for management and intake agents' });
  }
  return {
    inquiry: {
      AND: [inquiryScopeWhere(actor), ...(cityId ? [{ listing: { sub_city: { city_id: cityId } } }] : [])],
    },
    requirement: { AND: [requirementScopeWhere(actor), cityFilter(cityId)] },
    selfOnly: false,
  };
}

export interface HandleTiming {
  agentId: string;
  minutes: number;
}

/** Mean of `values`, rounded; null for none. Pure. */
export function meanRounded(values: readonly number[]): number | null {
  return values.length === 0 ? null : Math.round(values.reduce((s, v) => s + v, 0) / values.length);
}

export async function getIntakeReport(
  actor: Actor,
  filters: ReportFilters = {},
  db: Db = prisma,
): Promise<IntakeReport> {
  assertCouldAct(actor, 'requirement.read');
  const scope = intakeScope(actor, filters.cityId);
  const created = dateRangeOf(filters.dateFrom, filters.dateTo);
  const inRange = created ? { created_at: created } : {};

  const inquiryBase: Prisma.InquiryWhereInput = { AND: [scope.inquiry, inRange] };
  const reqBase: Prisma.PropertyRequirementWhereInput = { AND: [scope.requirement, inRange] };

  const [
    received, humanHandled, systemClosed, open,
    outcomeRows, timingRows,
    reqCreated, reqQualified, openedRows,
  ] = await Promise.all([
    db.inquiry.count({ where: inquiryBase }),
    db.inquiry.count({ where: { AND: [inquiryBase, { handled_by_id: { not: null } }] } }),
    // A self-scoped agent has no system rows: `handled_by_id = me` excludes them.
    scope.selfOnly
      ? Promise.resolve(0)
      : db.inquiry.count({ where: { AND: [inquiryBase, { handled_at: { not: null }, handled_by_id: null }] } }),
    scope.selfOnly ? Promise.resolve(0) : db.inquiry.count({ where: { AND: [inquiryBase, { handled_at: null }] } }),
    db.inquiry.groupBy({
      by: ['handled_by_id', 'outcome'],
      where: { AND: [inquiryBase, { handled_by_id: { not: null } }] },
      _count: { _all: true },
    }),
    db.inquiry.findMany({
      where: { AND: [inquiryBase, { handled_by_id: { not: null }, handled_at: { not: null } }] },
      select: { handled_by_id: true, created_at: true, handled_at: true },
      orderBy: { created_at: 'desc' },
      take: TIMING_CAP,
    }),
    db.propertyRequirement.count({ where: reqBase }),
    db.propertyRequirement.count({ where: { AND: [reqBase, { qualified_at: { not: null } }] } }),
    db.propertyRequirement.groupBy({
      by: ['created_by_id'],
      where: { AND: [reqBase, { created_by_id: { not: null } }] },
      _count: { _all: true },
    }),
  ]);

  // `qualified` per opener needs the qualified subset grouped the same way.
  const qualifiedRows =
    openedRows.length === 0
      ? []
      : await db.propertyRequirement.groupBy({
          by: ['created_by_id'],
          where: { AND: [reqBase, { created_by_id: { not: null }, qualified_at: { not: null } }] },
          _count: { _all: true },
        });

  const byAgent = new Map<string, { linked: number; unreachable: number; spam: number; handled: number }>();
  const bump = (id: string) => byAgent.get(id) ?? { linked: 0, unreachable: 0, spam: 0, handled: 0 };
  const totals = { linked: 0, unreachable: 0, spam: 0 };
  for (const r of outcomeRows) {
    const id = r.handled_by_id as string;
    const cur = bump(id);
    cur.handled += r._count._all;
    if (r.outcome === 'linked') {
      cur.linked += r._count._all;
      totals.linked += r._count._all;
    } else if (r.outcome === 'unreachable') {
      cur.unreachable += r._count._all;
      totals.unreachable += r._count._all;
    } else if (r.outcome === 'spam') {
      cur.spam += r._count._all;
      totals.spam += r._count._all;
    }
    byAgent.set(id, cur);
  }

  const minutesByAgent = new Map<string, number[]>();
  const allMinutes: number[] = [];
  for (const t of timingRows) {
    const minutes = Math.max(0, (t.handled_at!.getTime() - t.created_at.getTime()) / MINUTE_MS);
    allMinutes.push(minutes);
    const id = t.handled_by_id as string;
    const list = minutesByAgent.get(id) ?? [];
    list.push(minutes);
    minutesByAgent.set(id, list);
  }

  const openedBy = new Map(openedRows.map((r) => [r.created_by_id as string, r._count._all]));
  const qualifiedBy = new Map(qualifiedRows.map((r) => [r.created_by_id as string, r._count._all]));

  // Everyone who either handled an inquiry or opened a requirement in range.
  const agentIds = [...new Set([...byAgent.keys(), ...openedBy.keys()])];
  const profiles =
    agentIds.length === 0
      ? []
      : await db.profile.findMany({
          where: { id: { in: agentIds }, role: { in: ['intake_agent'] } },
          select: { id: true, full_name: true },
        });
  const nameById = new Map(profiles.map((p) => [p.id, p.full_name]));

  const perAgent: IntakeAgentRow[] = profiles
    .map((p) => {
      const o = byAgent.get(p.id) ?? { linked: 0, unreachable: 0, spam: 0, handled: 0 };
      const opened = openedBy.get(p.id) ?? 0;
      const qualified = qualifiedBy.get(p.id) ?? 0;
      return {
        agentId: p.id,
        agentName: nameById.get(p.id) ?? 'Unknown',
        handled: o.handled,
        linked: o.linked,
        unreachable: o.unreachable,
        spam: o.spam,
        unreachableRate: rate(o.unreachable, o.handled),
        avgHandleMinutes: meanRounded(minutesByAgent.get(p.id) ?? []),
        opened,
        qualified,
        qualificationRate: rate(qualified, opened),
      };
    })
    .sort((a, b) => b.handled - a.handled || a.agentName.localeCompare(b.agentName));

  let backlog: IntakeReport['backlog'] = null;
  if (!scope.selfOnly) {
    const place = scope.requirement;
    const [openInquiries, awaitingQualification, awaitingAdvisor] = await Promise.all([
      db.inquiry.count({ where: { AND: [scope.inquiry, { handled_at: null }] } }),
      db.propertyRequirement.count({ where: { AND: [place, { status: { in: ['new', 'qualifying'] } }] } }),
      db.propertyRequirement.count({
        where: { AND: [place, { status: 'qualifying', qualified_at: { not: null }, current_advisor_id: null }] },
      }),
    ]);
    backlog = { openInquiries, awaitingQualification, awaitingAdvisor };
  }

  return {
    totals: {
      received,
      handled: humanHandled,
      systemClosed,
      open,
      ...totals,
      unreachableRate: rate(totals.unreachable, humanHandled),
    },
    avgHandleMinutes: meanRounded(allMinutes),
    requirements: { created: reqCreated, qualified: reqQualified, qualificationRate: rate(reqQualified, reqCreated) },
    perAgent: scope.selfOnly ? perAgent.filter((a) => a.agentId === actor.id) : perAgent,
    selfScoped: scope.selfOnly,
    backlog,
  };
}
