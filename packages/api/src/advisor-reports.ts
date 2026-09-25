'use server';

/**
 * The advisor's own performance report (docs/advisor/sep_25_implementationplan.md
 * Phase 6, §2.18). Deliberately NOT a reuse of `/admin/reports/call-center`
 * (getCallCenterReport): that report's denominators are intake-shaped (attempts
 * answered, conversion-to-lead) and it explicitly excludes `advisor`
 * (middleware.ts ROUTE_RULES) — an advisor's case load starts at qualification,
 * not at the phone queue. Self-scoped like getAdvisorDashboard, not
 * oversight-inclusive like getAdvisorDeals/getAdvisorOfferQueue: this is a
 * personal scorecard, not a case record a manager needs to audit row-by-row.
 *
 * Every number here is derived from data that already exists — no new tables,
 * no new columns, no financial/commission figures (plan §2.18's own posture,
 * "avoid exposing financial/admin configuration unless the role needs it").
 */

import { prisma } from '@Gezalink/database';
import { appError, err } from './errors';
import { getMyProfile } from './profile';

const ROLES = ['advisor'];

export interface AdvisorReport {
  leads: {
    received: number;
    /** Leads with at least one AuditLog entry left by me (plan: "leads received/contacted"). */
    contacted: number;
    contactRate: number;
  };
  availability: {
    /** AuditLog rows I wrote with action `availability_verified` (a lead can be
     *  checked more than once across a swap, so this is a count of checks, not
     *  of leads). */
    checksLogged: number;
    /** ListerVerificationTask rows opened against my cases' listings. */
    listerTasksOpened: number;
  };
  showings: {
    total: number;
    completed: number;
    interested: number;
    /** interested / completed, 0 when nothing has completed yet. */
    conversionRate: number;
  };
  offers: {
    total: number;
    negotiating: number;
    accepted: number;
    ghost: number;
  };
  deals: {
    total: number;
    completed: number;
  };
  followUps: {
    total: number;
    completed: number;
    missed: number;
    completionRate: number;
  };
  /** Average hours from Lead.created_at to my first audit-log touch on it.
   *  Null when I have no leads with a logged touch yet. */
  avgResponseTimeHours: number | null;
}

function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

export async function getAdvisorReport(): Promise<{ data: AdvisorReport | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ROLES.includes(actor.role)) return { data: null, error: appError('FORBIDDEN', 'Advisors only.') };

  try {
    const myLeads = await prisma.lead.findMany({
      where: { owning_advisor_id: actor.id },
      select: { id: true, created_at: true },
    });
    const leadIds = myLeads.map((l) => l.id);
    const leadCreatedAt = new Map(myLeads.map((l) => [l.id, l.created_at]));

    const [
      firstTouchRows,
      availabilityChecksLogged,
      listerTasksOpened,
      showings,
      offers,
      transactions,
      callbacks,
    ] = await Promise.all([
      // First AuditLog row per lead I left a trail on — `distinct` respects the
      // query's own `orderBy`, so this is exactly "earliest touch per lead"
      // (same pattern getAdvisorDashboard uses for "contacted").
      prisma.auditLog.findMany({
        where: { entity_type: 'lead', entity_id: { in: leadIds }, actor_id: actor.id },
        select: { entity_id: true, created_at: true },
        orderBy: { created_at: 'asc' },
        distinct: ['entity_id'],
      }),
      prisma.auditLog.count({
        where: { entity_type: 'lead', entity_id: { in: leadIds }, actor_id: actor.id, action: 'availability_verified' },
      }),
      // No Prisma relation on ListerVerificationTask.lead_id (raw FK, per the
      // model's own comment) — scope through the precomputed lead-id list.
      prisma.listerVerificationTask.count({ where: { lead_id: { in: leadIds } } }),
      prisma.showingRequest.findMany({
        where: { lead: { owning_advisor_id: actor.id } },
        select: { outcome: true },
      }),
      // Same field getAdvisorOfferQueue scopes on — assigned_advisor_id carries
      // both the `advisor` role and any pre-cutover call_center_agent case.
      prisma.offer.findMany({
        where: { assigned_advisor_id: actor.id },
        select: { status: true },
      }),
      prisma.listingTransaction.findMany({
        where: { lead: { owning_advisor_id: actor.id } },
        select: { verification_status: true },
      }),
      prisma.callback.findMany({
        where: { assigned_to_id: actor.id },
        select: { status: true },
      }),
    ]);

    const contacted = firstTouchRows.length;
    const responseHours = firstTouchRows
      .map((r) => {
        const createdAt = leadCreatedAt.get(r.entity_id);
        return createdAt ? (r.created_at.getTime() - createdAt.getTime()) / 3_600_000 : null;
      })
      .filter((h): h is number => h !== null && h >= 0);
    const avgResponseTimeHours = responseHours.length
      ? responseHours.reduce((sum, h) => sum + h, 0) / responseHours.length
      : null;

    const completedShowings = showings.filter((s) => s.outcome !== null);
    const interestedShowings = showings.filter((s) => s.outcome === 'interested');

    const data: AdvisorReport = {
      leads: {
        received: myLeads.length,
        contacted,
        contactRate: rate(contacted, myLeads.length),
      },
      availability: {
        checksLogged: availabilityChecksLogged,
        listerTasksOpened,
      },
      showings: {
        total: showings.length,
        completed: completedShowings.length,
        interested: interestedShowings.length,
        conversionRate: rate(interestedShowings.length, completedShowings.length),
      },
      offers: {
        total: offers.length,
        negotiating: offers.filter((o) => o.status === 'awaiting_tenant').length,
        accepted: offers.filter((o) => o.status === 'accepted').length,
        ghost: offers.filter((o) => o.status === 'ghost').length,
      },
      deals: {
        total: transactions.length,
        completed: transactions.filter((t) => t.verification_status === 'verified').length,
      },
      followUps: {
        total: callbacks.length,
        completed: callbacks.filter((c) => c.status === 'completed').length,
        missed: callbacks.filter((c) => c.status === 'missed').length,
        completionRate: rate(callbacks.filter((c) => c.status === 'completed').length, callbacks.length),
      },
      avgResponseTimeHours,
    };

    return { data, error: null };
  } catch (e) {
    console.error('[getAdvisorReport]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
