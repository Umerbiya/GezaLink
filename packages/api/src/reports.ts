'use server';

import { prisma, type Prisma } from '@Gezalink/database';
import { appError } from './errors';
import { getMyProfile } from './profile';
import {
  attemptExpiryWarningCutoff,
  requestAgingCutoff,
  offerWarningCutoff,
  offerBreachCutoff,
  callbackWarningCutoff,
} from './call-center-sla';

/**
 * Platform reports (pr.web-portal §1.7). All list reports are cursor-paginated
 * (never offset) and Decimal-safe (amounts serialized as strings). Super Admin
 * sees platform-wide data; City Admin is scoped to their city (§2.9).
 */

const PAGE = 50;

interface Paged<T> {
  data: T[];
  nextCursor: string | null;
  error: null;
}
type ReportResult<T> = Paged<T> | { data: null; nextCursor: null; error: ReturnType<typeof appError> };

async function resolveScope(): Promise<
  | { cityId: string | null; noResults: boolean; error: null }
  | { cityId: null; noResults: false; error: ReturnType<typeof appError> }
> {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) {
    return { cityId: null, noResults: false, error: appError('UNAUTHORIZED', 'Reports are restricted to admins.') };
  }
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    // No assigned city → show nothing. Flag it explicitly so callers return an
    // empty result rather than filtering on a non-UUID sentinel, which Postgres
    // rejects ("invalid input syntax for type uuid") and would surface as a
    // generic load error.
    if (!ca?.assigned_city_id) return { cityId: null, noResults: true, error: null };
    return { cityId: ca.assigned_city_id, noResults: false, error: null };
  }
  return { cityId: null, noResults: false, error: null }; // super_admin → all cities
}

function daysBetween(from: Date | null, to: Date): number | null {
  if (!from) return null;
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

// ── Listings report ───────────────────────────────────────────────────────────

export interface ListingsReportRow {
  id: string;
  title: string;
  price: string;
  listing_source: string;
  status: string;
  is_high_value: boolean;
  days_on_platform: number | null;
  sub_city: string;
  city: string;
}

export async function getListingsReport(filters?: {
  city_id?: string;
  sub_city_id?: string;
  listing_source?: string;
  listing_tier?: string;
  status?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
}): Promise<ReportResult<ListingsReportRow>> {
  const scope = await resolveScope();
  if (scope.error) return { data: null, nextCursor: null, error: scope.error };
  if (scope.noResults) return { data: [], nextCursor: null, error: null };

  const where: Prisma.ListingWhereInput = {
    deleted_at: null,
    ...(filters?.status ? { status: filters.status as Prisma.ListingWhereInput['status'] } : {}),
    ...(filters?.listing_source ? { listing_source: filters.listing_source as Prisma.ListingWhereInput['listing_source'] } : {}),
    ...(filters?.listing_tier ? { listing_tier: filters.listing_tier as Prisma.ListingWhereInput['listing_tier'] } : {}),
    ...(filters?.sub_city_id ? { sub_city_id: filters.sub_city_id } : {}),
    ...(scope.cityId ? { sub_city: { city_id: scope.cityId } } : filters?.city_id ? { sub_city: { city_id: filters.city_id } } : {}),
    ...(filters?.date_from || filters?.date_to
      ? { created_at: { ...(filters.date_from ? { gte: new Date(filters.date_from) } : {}), ...(filters.date_to ? { lte: endOfDay(filters.date_to) } : {}) } }
      : {}),
  };

  const rows = await prisma.listing.findMany({
    where,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, title: true, price: true, listing_source: true, status: true,
      is_high_value: true, created_at: true, activated_at: true,
      sub_city: { select: { name: true, city: { select: { name: true } } } },
    },
  });

  const now = new Date();
  const data = rows.map((l) => ({
    id: l.id,
    title: l.title,
    price: l.price.toString(),
    listing_source: l.listing_source,
    status: l.status,
    is_high_value: l.is_high_value,
    days_on_platform: daysBetween(l.activated_at ?? l.created_at, now),
    sub_city: l.sub_city.name,
    city: l.sub_city.city.name,
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

// ── Deals report ───────────────────────────────────────────────────────────────

export interface DealsReportRow {
  id: string;
  listing: string;
  city: string;
  closing_price: string;
  contract_type: string | null;
  total_commission: string | null;
  verification_status: string;
  closed_at: Date;
  verified_at: Date | null;
}

export async function getDealsReport(filters?: {
  verification_status?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
}): Promise<ReportResult<DealsReportRow>> {
  const scope = await resolveScope();
  if (scope.error) return { data: null, nextCursor: null, error: scope.error };
  if (scope.noResults) return { data: [], nextCursor: null, error: null };

  const where: Prisma.ListingTransactionWhereInput = {
    ...(filters?.verification_status ? { verification_status: filters.verification_status as Prisma.ListingTransactionWhereInput['verification_status'] } : {}),
    ...(scope.cityId ? { listing: { sub_city: { city_id: scope.cityId } } } : {}),
    ...(filters?.date_from || filters?.date_to
      ? { closed_at: { ...(filters.date_from ? { gte: new Date(filters.date_from) } : {}), ...(filters.date_to ? { lte: endOfDay(filters.date_to) } : {}) } }
      : {}),
  };

  const rows = await prisma.listingTransaction.findMany({
    where,
    orderBy: [{ closed_at: 'desc' }, { id: 'desc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, closing_price: true, contract_type: true, total_commission: true,
      verification_status: true, closed_at: true, verified_at: true,
      listing: { select: { title: true, sub_city: { select: { city: { select: { name: true } } } } } },
    },
  });

  const data = rows.map((d) => ({
    id: d.id,
    listing: d.listing.title,
    city: d.listing.sub_city.city.name,
    closing_price: d.closing_price.toString(),
    contract_type: d.contract_type,
    total_commission: d.total_commission?.toString() ?? null,
    verification_status: d.verification_status,
    closed_at: d.closed_at,
    verified_at: d.verified_at,
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

// ── Commissions report ───────────────────────────────────────────────────────

export interface CommissionsReportRow {
  id: string;
  recipient: string;
  recipient_type: string;
  amount: string;
  status: string;
  payment_channel: string | null;
  payment_reference: string | null;
  payment_date: Date | null;
  aging_days: number | null;
}

export async function getCommissionsReport(filters?: {
  payout_type?: string;
  status?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
}): Promise<ReportResult<CommissionsReportRow>> {
  const scope = await resolveScope();
  if (scope.error) return { data: null, nextCursor: null, error: scope.error };
  if (scope.noResults) return { data: [], nextCursor: null, error: null };

  const where: Prisma.PayoutRequestWhereInput = {
    ...(filters?.payout_type ? { payout_type: filters.payout_type as Prisma.PayoutRequestWhereInput['payout_type'] } : {}),
    ...(filters?.status ? { status: filters.status as Prisma.PayoutRequestWhereInput['status'] } : {}),
    ...(scope.cityId ? { transaction: { listing: { sub_city: { city_id: scope.cityId } } } } : {}),
    ...(filters?.date_from || filters?.date_to
      ? { created_at: { ...(filters.date_from ? { gte: new Date(filters.date_from) } : {}), ...(filters.date_to ? { lte: endOfDay(filters.date_to) } : {}) } }
      : {}),
  };

  const rows = await prisma.payoutRequest.findMany({
    where,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, amount: true, status: true, payout_type: true, payment_channel: true,
      payment_reference: true, payment_date: true, created_at: true, resolved_at: true,
      payee: { select: { full_name: true } },
    },
  });

  const now = new Date();
  const data = rows.map((p) => ({
    id: p.id,
    recipient: p.payee.full_name,
    recipient_type: p.payout_type,
    amount: p.amount.toString(),
    status: p.status,
    payment_channel: p.payment_channel,
    payment_reference: p.payment_reference,
    payment_date: p.payment_date,
    // Aging: settled rows age to their resolution; open rows age to now.
    aging_days: daysBetween(p.created_at, p.status === 'settled' && p.resolved_at ? p.resolved_at : now),
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

// ── Leakage indicators ───────────────────────────────────────────────────────

export interface LeakageReportRow {
  id: string;
  title: string;
  status: string;
  sub_city: string;
  city: string;
  showings: number;
  marked_at: Date;
}

/**
 * Listings marked Rented/Sold Outside Platform that ALSO had a completed showing —
 * the strongest bypass signal (§1.7, §1.1 critical alert).
 */
export async function getLeakageReport(filters?: { cursor?: string }): Promise<ReportResult<LeakageReportRow>> {
  const scope = await resolveScope();
  if (scope.error) return { data: null, nextCursor: null, error: scope.error };
  if (scope.noResults) return { data: [], nextCursor: null, error: null };

  const where: Prisma.ListingWhereInput = {
    status: { in: ['rented_outside_platform', 'sold_outside_platform'] },
    showing_requests: { some: { status: { in: ['completed', 'confirmed', 'in_progress'] } } },
    ...(scope.cityId ? { sub_city: { city_id: scope.cityId } } : {}),
  };

  const rows = await prisma.listing.findMany({
    where,
    orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, title: true, status: true, updated_at: true,
      sub_city: { select: { name: true, city: { select: { name: true } } } },
      _count: { select: { showing_requests: true } },
    },
  });

  const data = rows.map((l) => ({
    id: l.id,
    title: l.title,
    status: l.status,
    sub_city: l.sub_city.name,
    city: l.sub_city.city.name,
    showings: l._count.showing_requests,
    marked_at: l.updated_at,
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

function endOfDay(iso: string): Date {
  const d = new Date(iso);
  d.setHours(23, 59, 59, 999);
  return d;
}

/** Resolve the effective city filter: City Admin is pinned to their city; Super Admin may pass one. */
function effectiveCity(scopeCityId: string | null, filterCityId?: string): string | null {
  return scopeCityId ?? filterCityId ?? null;
}

function dateRange(from?: string, to?: string): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  return { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: endOfDay(to) } : {}) };
}

// ── Leads funnel (§1.7) ──────────────────────────────────────────────────────

export interface FunnelStep {
  label: string;
  count: number;
  /** Conversion % from the previous step (0–100), null for the first step. */
  conversionFromPrev: number | null;
}

export async function getLeadsFunnelReport(filters?: {
  city_id?: string;
  date_from?: string;
  date_to?: string;
}): Promise<{ data: FunnelStep[] | null; error: ReturnType<typeof appError> | null }> {
  const scope = await resolveScope();
  if (scope.error) return { data: null, error: scope.error };
  if (scope.noResults) return { data: [], error: null };
  const cityId = effectiveCity(scope.cityId, filters?.city_id);
  const listingScope = cityId ? { sub_city: { city_id: cityId } } : {};
  const created = dateRange(filters?.date_from, filters?.date_to);
  const withCreated = created ? { created_at: created } : {};

  const [attempts, leads, qualified, withShowing, interested, closed, verified] = await Promise.all([
    prisma.contactAttempt.count({ where: { listing: listingScope, ...withCreated } }),
    prisma.lead.count({ where: { listing: listingScope, ...withCreated } }),
    prisma.lead.count({ where: { listing: listingScope, ...withCreated, status: { in: ['qualified', 'availability_confirmed', 'showing_scheduled', 'negotiating', 'converted'] } } }),
    prisma.lead.count({ where: { listing: listingScope, ...withCreated, showing_requests: { some: {} } } }),
    prisma.showingRequest.count({ where: { listing: listingScope, outcome: 'interested' } }),
    // Negotiation (Stage 8) is manual/off-platform — "Agreement" is no longer a
    // tracked lead status. A closed ListingTransaction (Stage 9) is the real
    // signal that terms were agreed and the deal was recorded.
    prisma.listingTransaction.count({ where: { listing: listingScope, ...(created ? { closed_at: created } : {}) } }),
    prisma.listingTransaction.count({ where: { listing: listingScope, verification_status: 'verified' } }),
  ]);

  const raw: [string, number][] = [
    ['Contact attempts', attempts],
    ['Leads', leads],
    ['Qualified', qualified],
    ['Showing', withShowing],
    ['Interested', interested],
    ['Closed', closed],
    ['Verified', verified],
  ];

  const data: FunnelStep[] = raw.map(([label, count], i) => {
    const prev = i > 0 ? raw[i - 1][1] : null;
    return {
      label,
      count,
      conversionFromPrev: prev && prev > 0 ? Math.round((count / prev) * 1000) / 10 : i === 0 ? null : 0,
    };
  });

  return { data, error: null };
}

// ── Call-center performance (§1.7, extended Phase 7) ─────────────────────────
//
// Phase 7 of docs/callcenter/sep_25_implementationplan.md §5 — this report
// measured ContactAttempt and nothing else: find-me briefs, offers, ghost/
// lister chases and callbacks all contributed zero, so an agent who spent a
// shift on find-me work read as idle. This extends it to every channel and
// adds the two items the plan calls the highest-value additions: the
// closure-reason mix (LeadClosureReason was written and read by no report —
// see the column's own comment in schema.prisma) and per-queue SLA
// performance through the Phase 5 vocabulary (call-center-sla.ts).

export interface CallCenterReport {
  // `unreachable` (Phase 2 of docs/callcenter/sep_25_implementationplan.md
  // §2.8) gets its own line rather than folding into `expired`: it is an agent
  // giving up after dialling, not the cron sweeping a row nobody tried — the
  // two must stay distinguishable here or the report re-creates the exact
  // ambiguity `ContactAttemptStatus.unreachable` exists to remove.
  totals: { received: number; converted: number; expired: number; unreachable: number };
  avgTimeToConvertMinutes: number | null;
  perAgent: { agentId: string; agentName: string; converted: number; avgMinutes: number | null }[];
  /** True when the viewer is a `call_center_agent`: `perAgent` above then
   *  holds only their own row. §5 Phase 7 item 3 — agents get their own
   *  numbers; team comparisons stay `city_admin`+. */
  selfScoped: boolean;
  findMe: { received: number; matched: number; closed: number };
  callbacks: { scheduled: number; completed: number; missed: number; cancelled: number };
  /** `qualified` = leads that reached `qualified` or further (mirrors the
   *  Qualified step of getLeadsFunnelReport), out of leads created in range. */
  leads: { total: number; qualified: number };
  closureReasons: { reason: string; count: number }[];
  advisorHandoffs: { advisorId: string; advisorName: string; count: number }[];
  /** Current backlog, NOT date-range scoped — "right now", same posture the
   *  hub banner's SLA tiles take (call-center-hub.ts). */
  slaSnapshot: { kind: 'attempts' | 'findMe' | 'offers' | 'listerChase' | 'callbacks'; normal: number; warning: number; breached: number }[];
}

// NOT exported: this file has 'use server' at the top, and a 'use server' file
// may only export async functions — a plain const export breaks the build
// ("A 'use server' file can only export async functions, found object").
const EMPTY_CALL_CENTER_REPORT: CallCenterReport = {
  totals: { received: 0, converted: 0, expired: 0, unreachable: 0 },
  avgTimeToConvertMinutes: null,
  perAgent: [],
  selfScoped: false,
  findMe: { received: 0, matched: 0, closed: 0 },
  callbacks: { scheduled: 0, completed: 0, missed: 0, cancelled: 0 },
  leads: { total: 0, qualified: 0 },
  closureReasons: [],
  advisorHandoffs: [],
  slaSnapshot: [],
};

/** Mirrors the Qualified step of getLeadsFunnelReport above. */
const QUALIFIED_STATUSES = ['qualified', 'availability_confirmed', 'showing_scheduled', 'negotiating', 'converted'] as const;

/**
 * Scope for the call-center report specifically — the only report that
 * admits `call_center_agent` (§5 Phase 7 item 3). Kept separate from
 * `resolveScope()` above, which every other report on this page still uses
 * unchanged and which must stay admin-only.
 */
async function resolveCallCenterReportScope(): Promise<
  | { cityIds: string[] | null; selfOnly: boolean; actorId: string; error: null }
  | { cityIds: null; selfOnly: false; actorId: null; error: ReturnType<typeof appError> }
> {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin', 'call_center_agent'].includes(actor.role)) {
    return { cityIds: null, selfOnly: false, actorId: null, error: appError('UNAUTHORIZED', 'Reports are restricted to admins and call center agents.') };
  }
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    // No assigned city → `in: []` below matches nothing, same net effect as
    // the noResults short-circuit resolveScope() uses.
    return { cityIds: ca?.assigned_city_id ? [ca.assigned_city_id] : [], selfOnly: false, actorId: actor.id, error: null };
  }
  if (actor.role === 'call_center_agent') {
    const rows = await prisma.callCenterAssignment.findMany({ where: { profile_id: actor.id }, select: { city_id: true } });
    return { cityIds: rows.map((r) => r.city_id), selfOnly: true, actorId: actor.id, error: null };
  }
  return { cityIds: null, selfOnly: false, actorId: actor.id, error: null }; // super_admin — platform-wide
}

export async function getCallCenterReport(filters?: {
  city_id?: string;
  date_from?: string;
  date_to?: string;
}): Promise<{ data: CallCenterReport | null; error: ReturnType<typeof appError> | null }> {
  const scope = await resolveCallCenterReportScope();
  if (scope.error) return { data: null, error: scope.error };

  // city_admin/call_center_agent are pinned to their own scope; a super_admin
  // may additionally pass a single city filter (unchanged from before).
  const cityIds = scope.cityIds !== null ? scope.cityIds : filters?.city_id ? [filters.city_id] : null;
  const { selfOnly, actorId } = scope;

  const listingScope = cityIds ? { sub_city: { city_id: { in: cityIds } } } : {};
  // Find-me briefs carry their own denormalized city_id but may be null
  // (pre-scoping rows) — same OR the hub banner's requestScope uses.
  const requestScope = cityIds ? { OR: [{ city_id: { in: cityIds } }, { city_id: null }] } : {};
  const leadScope = cityIds ? { city_id: { in: cityIds } } : {};
  const created = dateRange(filters?.date_from, filters?.date_to);
  const withCreated = created ? { created_at: created } : {};
  const baseWhere = { listing: listingScope, ...withCreated };

  // Callbacks have no city column (Callback is ASSIGNED, not pooled — see the
  // model's own comment) — scoped by the agents assigned to this scope's
  // cities instead, or by the actor alone when self-scoped.
  const callbackAgentIds = selfOnly
    ? [actorId]
    : cityIds
      ? [...new Set((await prisma.callCenterAssignment.findMany({ where: { city_id: { in: cityIds } }, select: { profile_id: true } })).map((a) => a.profile_id))]
      : null;
  const callbackScope = callbackAgentIds ? { assigned_to_id: { in: callbackAgentIds } } : {};

  const [
    received, converted, expired, unreachable, convertedRows,
    findMeReceived, findMeMatched, findMeClosed,
    cbScheduled, cbCompleted, cbMissed, cbCancelled,
    leadsTotal, leadsQualified,
    closureRows, advisorHandoffRows,
  ] = await Promise.all([
    prisma.contactAttempt.count({ where: baseWhere }),
    prisma.contactAttempt.count({ where: { ...baseWhere, status: 'converted' } }),
    prisma.contactAttempt.count({ where: { ...baseWhere, status: 'expired' } }),
    prisma.contactAttempt.count({ where: { ...baseWhere, status: 'unreachable' } }),
    // Bounded fetch to compute time-to-convert + per-agent breakdown in JS
    // (Prisma can't aggregate a timestamp difference). Reports are run rarely.
    prisma.contactAttempt.findMany({
      where: { ...baseWhere, status: 'converted', converted_at: { not: null }, converted_by_id: { not: null } },
      select: { converted_by_id: true, created_at: true, converted_at: true },
      take: 5000,
    }),
    prisma.propertyRequest.count({ where: { ...requestScope, ...withCreated } }),
    prisma.propertyRequest.count({ where: { ...requestScope, status: 'matched', ...(created ? { matched_at: created } : {}) } }),
    prisma.propertyRequest.count({ where: { ...requestScope, status: 'closed', ...(created ? { closed_at: created } : {}) } }),
    prisma.callback.count({ where: { ...callbackScope, ...withCreated } }),
    prisma.callback.count({ where: { ...callbackScope, status: 'completed', ...(created ? { completed_at: created } : {}) } }),
    prisma.callback.count({ where: { ...callbackScope, status: 'missed', ...(created ? { updated_at: created } : {}) } }),
    prisma.callback.count({ where: { ...callbackScope, status: 'cancelled', ...(created ? { updated_at: created } : {}) } }),
    prisma.lead.count({ where: { ...leadScope, ...withCreated } }),
    prisma.lead.count({ where: { ...leadScope, ...withCreated, status: { in: [...QUALIFIED_STATUSES] } } }),
    // The only reason closure_reason exists is to be aggregated (schema.prisma's
    // own comment on the column) — this is that aggregation, closed in range.
    prisma.lead.groupBy({
      by: ['closure_reason'],
      where: { ...leadScope, closure_reason: { not: null }, ...(created ? { closed_at: created } : {}) },
      _count: { _all: true },
    }),
    prisma.lead.groupBy({
      by: ['owning_advisor_id'],
      where: { ...leadScope, owning_advisor_id: { not: null }, ...withCreated },
      _count: { _all: true },
    }),
  ]);

  const agentStats = new Map<string, { total: number; sumMinutes: number }>();
  let sumAllMinutes = 0;
  for (const r of convertedRows) {
    const minutes = (r.converted_at!.getTime() - r.created_at.getTime()) / 60_000;
    sumAllMinutes += minutes;
    const key = r.converted_by_id!;
    const cur = agentStats.get(key) ?? { total: 0, sumMinutes: 0 };
    cur.total += 1;
    cur.sumMinutes += minutes;
    agentStats.set(key, cur);
  }

  const agentIds = selfOnly ? [actorId] : [...agentStats.keys()];
  const advisorIds = advisorHandoffRows.map((r) => r.owning_advisor_id!).filter(Boolean);
  const profiles = await prisma.profile.findMany({ where: { id: { in: [...new Set([...agentIds, ...advisorIds])] } }, select: { id: true, full_name: true } });
  const nameById = new Map(profiles.map((p) => [p.id, p.full_name]));

  const perAgent = agentIds
    .filter((id) => agentStats.has(id))
    .map((id) => {
      const s = agentStats.get(id)!;
      return {
        agentId: id,
        agentName: nameById.get(id) ?? 'Unknown',
        converted: s.total,
        avgMinutes: s.total > 0 ? Math.round(s.sumMinutes / s.total) : null,
      };
    })
    .sort((a, b) => b.converted - a.converted);

  const closureReasons = closureRows
    .map((r) => ({ reason: r.closure_reason as string, count: r._count._all }))
    .sort((a, b) => b.count - a.count);

  const advisorHandoffs = advisorHandoffRows
    .map((r) => ({ advisorId: r.owning_advisor_id!, advisorName: nameById.get(r.owning_advisor_id!) ?? 'Unknown', count: r._count._all }))
    .sort((a, b) => b.count - a.count);

  const slaSnapshot = await buildCallCenterSlaSnapshot({ listingScope, requestScope, callbackScope });

  return {
    data: {
      totals: { received, converted, expired, unreachable },
      avgTimeToConvertMinutes: convertedRows.length > 0 ? Math.round(sumAllMinutes / convertedRows.length) : null,
      perAgent,
      selfScoped: selfOnly,
      findMe: { received: findMeReceived, matched: findMeMatched, closed: findMeClosed },
      callbacks: { scheduled: cbScheduled, completed: cbCompleted, missed: cbMissed, cancelled: cbCancelled },
      leads: { total: leadsTotal, qualified: leadsQualified },
      closureReasons,
      advisorHandoffs,
      slaSnapshot,
    },
    error: null,
  };
}

/**
 * Current-backlog SLA snapshot per queue, through the Phase 5 vocabulary
 * (call-center-sla.ts) — counts only, mirroring how call-center-hub.ts's own
 * SLA tiles are computed (cheap Prisma predicates, never a full-row fetch).
 * Offers reuse the same OFFER_WARNING_HOURS/OFFER_BREACH_HOURS cutoffs
 * offers.ts's computeOfferPriority derives its bucket from — this counts
 * rather than scores, so it does not need that function's buyer-fit/momentum
 * inputs.
 */
async function buildCallCenterSlaSnapshot(scope: {
  listingScope: Prisma.ContactAttemptWhereInput['listing'];
  requestScope: Prisma.PropertyRequestWhereInput;
  callbackScope: Prisma.CallbackWhereInput;
}): Promise<CallCenterReport['slaSnapshot']> {
  const now = new Date();
  const expiringBy = attemptExpiryWarningCutoff(now);
  const agingBefore = requestAgingCutoff(now);
  const offerWarnBefore = offerWarningCutoff(now);
  const offerBreachBefore = offerBreachCutoff(now);
  const callbackWarnBy = callbackWarningCutoff(now);
  const listerListingScope = { listing: scope.listingScope ?? {} };
  const offerListingScope = { listing: scope.listingScope ?? {} };

  const [
    attemptsOpen, attemptsWarning,
    findMeOpen, findMeWarning,
    offersOpen, offersWarning, offersBreached,
    listerOpen, listerBreached, listerWarning,
    callbacksOpen, callbacksWarning, callbacksBreached,
  ] = await Promise.all([
    prisma.contactAttempt.count({ where: { status: 'pending', expires_at: { gt: now }, listing: scope.listingScope } }),
    prisma.contactAttempt.count({ where: { status: 'pending', expires_at: { gt: now, lte: expiringBy }, listing: scope.listingScope } }),
    prisma.propertyRequest.count({ where: { status: 'pending', ...scope.requestScope } }),
    prisma.propertyRequest.count({ where: { status: 'pending', created_at: { lt: agingBefore }, ...scope.requestScope } }),
    prisma.offer.count({ where: { status: { in: ['awaiting_owner', 'awaiting_tenant'] }, backup_queued_at: null, ...offerListingScope } }),
    prisma.offer.count({ where: { status: 'awaiting_owner', updated_at: { lte: offerWarnBefore, gt: offerBreachBefore }, ...offerListingScope } }),
    prisma.offer.count({ where: { status: 'awaiting_owner', updated_at: { lte: offerBreachBefore }, ...offerListingScope } }),
    prisma.listerVerificationTask.count({ where: { status: 'open', ...listerListingScope } }),
    prisma.listerVerificationTask.count({ where: { status: 'open', sla_due_at: { lt: now }, ...listerListingScope } }),
    prisma.listerVerificationTask.count({ where: { status: 'open', sla_due_at: { gte: now }, attempt_count: { gt: 0 }, ...listerListingScope } }),
    prisma.callback.count({ where: { status: 'scheduled', ...scope.callbackScope } }),
    prisma.callback.count({ where: { status: 'scheduled', due_at: { gte: now, lte: callbackWarnBy }, ...scope.callbackScope } }),
    prisma.callback.count({ where: { status: 'scheduled', due_at: { lt: now }, ...scope.callbackScope } }),
  ]);

  return [
    { kind: 'attempts', normal: attemptsOpen - attemptsWarning, warning: attemptsWarning, breached: 0 },
    { kind: 'findMe', normal: findMeOpen - findMeWarning, warning: findMeWarning, breached: 0 },
    { kind: 'offers', normal: offersOpen - offersWarning - offersBreached, warning: offersWarning, breached: offersBreached },
    { kind: 'listerChase', normal: listerOpen - listerWarning - listerBreached, warning: listerWarning, breached: listerBreached },
    { kind: 'callbacks', normal: callbacksOpen - callbacksWarning - callbacksBreached, warning: callbacksWarning, breached: callbacksBreached },
  ];
}

// ── Blocked-fallback impact report (pr.web-portal §4.5, §2.11) ─────────────────
// P10 records each scheduled showing in the audit log with new_value.is_fallback
// + a "fallback: <reason>" note when the primary rep (Premium broker) was
// unavailable and the chain fell back (SubCity → City → escalate). This report
// aggregates those fallback assignments by city + reason over a date range.

export interface FallbackReportRow {
  city: string;
  reason: string;
  count: number;
}

/** Extract the human reason from the audit note "Showing scheduled (fallback: X)". */
function fallbackReasonFromNote(note: string | null): string {
  if (!note) return 'Unknown';
  const m = note.match(/fallback:\s*(.+?)\)?\s*$/i);
  return m?.[1]?.trim() || 'Unknown';
}

export async function getBlockedFallbackReport(filters?: {
  date_from?: string;
  date_to?: string;
}): Promise<{ data: { rows: FallbackReportRow[]; total: number } | null; error: ReturnType<typeof appError> | null }> {
  const scope = await resolveScope();
  if (scope.error) return { data: null, error: scope.error };
  // City admin with no assigned city → nothing to show.
  if (scope.noResults) return { data: { rows: [], total: 0 }, error: null };

  const to = filters?.date_to ? new Date(filters.date_to) : new Date();
  const from = filters?.date_from
    ? new Date(filters.date_from)
    : new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
  const cityFilter = scope.cityId; // null = all cities

  try {
    const raw = await prisma.$queryRaw<{ city: string; note: string | null; count: number }[]>`
      SELECT c.name AS city, al.note AS note, COUNT(*)::int AS count
      FROM audit_logs al
      JOIN showing_requests sr ON sr.id = al.entity_id
      JOIN listings l ON l.id = sr.listing_id
      JOIN sub_cities sc ON sc.id = l.sub_city_id
      JOIN cities c ON c.id = sc.city_id
      WHERE al.action::text = 'showing_scheduled'
        AND (al.new_value->>'is_fallback')::boolean IS TRUE
        AND al.created_at >= ${from}
        AND al.created_at < ${to}
        AND (${cityFilter}::uuid IS NULL OR c.id = ${cityFilter}::uuid)
      GROUP BY c.name, al.note
      ORDER BY count DESC
    `;

    // Fold notes into human reasons (a city may have several note variants → merge).
    const merged = new Map<string, FallbackReportRow>();
    let total = 0;
    for (const r of raw) {
      const reason = fallbackReasonFromNote(r.note);
      const key = `${r.city}|${reason}`;
      const count = Number(r.count);
      total += count;
      const existing = merged.get(key);
      if (existing) existing.count += count;
      else merged.set(key, { city: r.city, reason, count });
    }

    const rows = [...merged.values()].sort((a, b) => b.count - a.count);
    return { data: { rows, total }, error: null };
  } catch (e) {
    console.error('[getBlockedFallbackReport]', e);
    return { data: null, error: appError('INTERNAL', 'Failed to build fallback report.') };
  }
}
