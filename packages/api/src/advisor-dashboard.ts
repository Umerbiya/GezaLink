'use server';

/**
 * The advisor's own dashboard (docs/advisor/sep_25_implementationplan.md
 * Phase 1, §2.1 "Dashboard"). One new read action — no new tables, no new
 * columns. Reuses `getAdvisorOfferQueue`'s bucket-then-score priority shape
 * and the shared `call-center-sla.ts` vocabulary rather than inventing a
 * second one.
 *
 * "Today's schedule" and the priority queue are UNION READS over three
 * existing timed/bucketed sources (ShowingRequest, Callback, Offer SLA) — the
 * same "read, don't build" posture `getCustomerCaseSummary` and
 * `getUnifiedInboxRows` already use elsewhere. There is deliberately no
 * advisor-facing calendar model: `CalendarSlot` belongs to the physical
 * showing rep (plan §2.1), and putting an advisor on it would enrol them in
 * the Stage-6 assignment cascade the module's whole premise keeps them out of.
 */

import { prisma } from '@Gezalink/database';
import { appError, err } from './errors';
import { getMyProfile } from './profile';
import { getAdvisorOfferQueue } from './offers';
import { leadSlaState, callbackSlaState, offerSlaStateFromBucket, type SlaState } from './call-center-sla';

const ROLES = ['advisor'];

// Statuses that count as "my active leads" — past intake, short of a
// terminal outcome (plan §2.1's "My Active Leads" card).
const ACTIVE_LEAD_STATUSES = ['qualified', 'availability_confirmed', 'showing_scheduled', 'negotiating'] as const;

export interface AdvisorDashboardCards {
  myActiveLeads: number;
  /** Cases handed to me I have not yet acted on — NOT platform-`new` leads,
   *  which are unowned by definition (plan §2.1). */
  newLeads: number;
  availabilityPending: number;
  showingsToday: number;
  offersAwaitingAction: number;
  followUpsDue: number;
  leadSlaBreaches: number;
  offerSlaBreaches: number;
  negotiations: number;
}

export type ScheduleItemKind = 'showing' | 'callback' | 'offer';

export interface ScheduleItem {
  kind: ScheduleItemKind;
  id: string;
  /** ISO timestamp for a showing/callback; null for an offer, which has no
   *  clock time — only an SLA edge, carried in `subtitle` (plan §2.1: "16:30
   *  Offer response" renders as a bucket, not a clock time). */
  at: string | null;
  label: string;
  subtitle: string;
  href: string;
  sla: SlaState;
}

export type PriorityItemKind = 'offer' | 'lead';

export interface PriorityItem {
  kind: PriorityItemKind;
  id: string;
  sla: SlaState;
  /** 0..1 within-bucket tiebreak, higher is more urgent. Offers reuse
   *  `computeOfferPriority`'s own score; leads derive one from how long past
   *  `sla_due_at` they are. */
  score: number;
  title: string;
  subtitle: string;
  href: string;
}

export interface AdvisorDashboard {
  cards: AdvisorDashboardCards;
  schedule: ScheduleItem[];
  priorityQueue: PriorityItem[];
}

const SLA_RANK: Record<SlaState, number> = { breached: 0, warning: 1, normal: 2 };

function fmtOverdue(hours: number): string {
  if (hours < 1) return 'just now';
  if (hours < 24) return `${Math.floor(hours)}h`;
  return `${Math.floor(hours / 24)}d`;
}

export async function getAdvisorDashboard(): Promise<{ data: AdvisorDashboard | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ROLES.includes(actor.role)) return { data: null, error: appError('FORBIDDEN', 'Advisors only.') };

  try {
    const now = new Date();
    const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);

    const [
      myActiveLeads,
      qualifiedLeads,
      contactedLeadIdRows,
      showings,
      callbacksDue,
      leadSlaBreachedRows,
      offerQueueRes,
    ] = await Promise.all([
      prisma.lead.count({ where: { owning_advisor_id: actor.id, status: { in: [...ACTIVE_LEAD_STATUSES] } } }),
      prisma.lead.findMany({
        where: { owning_advisor_id: actor.id, status: 'qualified' },
        select: { id: true },
      }),
      // "Contacted" = any audit trail this advisor left on the lead. A second
      // query, not a join — AuditLog.entity_id is an untyped pointer, not a
      // typed Lead relation.
      prisma.auditLog.findMany({
        where: { entity_type: 'lead', actor_id: actor.id },
        select: { entity_id: true },
        distinct: ['entity_id'],
      }),
      prisma.showingRequest.findMany({
        where: {
          lead: { owning_advisor_id: actor.id },
          scheduled_at: { gte: startOfDay, lte: endOfDay },
          status: { not: 'cancelled' },
        },
        select: { id: true, scheduled_at: true, lead_id: true, listing: { select: { title: true } } },
        orderBy: { scheduled_at: 'asc' },
      }),
      prisma.callback.findMany({
        where: { assigned_to_id: actor.id, status: 'scheduled', due_at: { lte: endOfDay } },
        select: {
          id: true,
          due_at: true,
          reason: true,
          lead_id: true,
          listing_id: true,
          lead: { select: { prospect_name: true } },
          listing: { select: { title: true } },
        },
        orderBy: { due_at: 'asc' },
      }),
      prisma.lead.findMany({
        where: { owning_advisor_id: actor.id, sla_breached: true },
        select: { id: true, prospect_name: true, sla_due_at: true, listing: { select: { title: true } } },
        orderBy: { sla_due_at: 'asc' },
      }),
      getAdvisorOfferQueue(),
    ]);

    const offers = offerQueueRes.data ?? [];
    const qualifiedLeadIds = new Set(qualifiedLeads.map((l) => l.id));
    const contactedCount = contactedLeadIdRows.filter((r) => qualifiedLeadIds.has(r.entity_id)).length;
    const newLeads = qualifiedLeadIds.size - contactedCount;

    const offerSlaBreaches = offers.filter((o) => o.priority.bucket === 'breached').length;
    const offersAwaitingAction = offers.filter(
      (o) => o.priority.bucket === 'breached' || o.priority.bucket === 'overdue',
    ).length;
    const negotiations = offers.filter((o) => o.priority.bucket === 'buyer_turn').length;

    const cards: AdvisorDashboardCards = {
      myActiveLeads,
      newLeads,
      availabilityPending: qualifiedLeadIds.size,
      showingsToday: showings.length,
      offersAwaitingAction,
      followUpsDue: callbacksDue.length,
      leadSlaBreaches: leadSlaBreachedRows.length,
      offerSlaBreaches,
      negotiations,
    };

    // ── Today's schedule — union of showings, callbacks, and urgent offers. ──
    const schedule: ScheduleItem[] = [
      ...showings.map((s): ScheduleItem => ({
        kind: 'showing',
        id: s.id,
        at: s.scheduled_at ? s.scheduled_at.toISOString() : null,
        label: s.listing.title,
        subtitle: 'Showing',
        href: `/admin/advisor/cases/${s.lead_id}`,
        sla: 'normal',
      })),
      ...callbacksDue.map((c): ScheduleItem => ({
        kind: 'callback',
        id: c.id,
        at: c.due_at.toISOString(),
        label: c.lead?.prospect_name ?? c.listing?.title ?? 'Follow-up',
        subtitle: c.reason.replace(/_/g, ' '),
        href: c.lead_id ? `/admin/advisor/cases/${c.lead_id}` : '/admin/advisor/follow-ups',
        sla: callbackSlaState(c.due_at, now),
      })),
      ...offers
        .filter((o) => o.priority.bucket === 'breached' || o.priority.bucket === 'overdue')
        .map((o): ScheduleItem => ({
          kind: 'offer',
          id: o.id,
          at: null,
          label: o.listing.title,
          subtitle: `Offer response — overdue ${fmtOverdue(o.priority.hours_waiting)}`,
          href: '/admin/call-center/offers',
          sla: offerSlaStateFromBucket(o.priority.bucket),
        })),
    ].sort((a, b) => {
      const rankDelta = SLA_RANK[a.sla] - SLA_RANK[b.sla];
      if (rankDelta !== 0) return rankDelta;
      if (a.at && b.at) return a.at.localeCompare(b.at);
      return a.at ? -1 : b.at ? 1 : 0;
    });

    // ── Priority queue — SLA-breached leads + urgent offers, one ordered list. ──
    const leadPriorityItems: PriorityItem[] = leadSlaBreachedRows.map((l) => {
      const hoursOverdue = l.sla_due_at ? Math.max(0, (now.getTime() - l.sla_due_at.getTime()) / 3_600_000) : 0;
      return {
        kind: 'lead',
        id: l.id,
        sla: leadSlaState({ sla_due_at: l.sla_due_at, sla_breached: true }, now),
        // One-week cap mirrors the log-scale cap computeOfferPriority uses for
        // its own age factor — a lead breached 3 days ago outranks one from an
        // hour ago, but the gap stops widening after that.
        score: Math.min(hoursOverdue / 168, 1),
        title: l.prospect_name,
        subtitle: l.listing.title,
        href: `/admin/advisor/cases/${l.id}`,
      };
    });
    const offerPriorityItems: PriorityItem[] = offers
      .filter((o) => o.priority.bucket !== 'fresh')
      .map((o) => ({
        kind: 'offer' as const,
        id: o.id,
        sla: offerSlaStateFromBucket(o.priority.bucket),
        score: o.priority.score,
        title: o.tenant_name,
        subtitle: o.listing.title,
        href: '/admin/call-center/offers',
      }));

    const priorityQueue = [...leadPriorityItems, ...offerPriorityItems].sort((a, b) => {
      const rankDelta = SLA_RANK[a.sla] - SLA_RANK[b.sla];
      return rankDelta !== 0 ? rankDelta : b.score - a.score;
    });

    return { data: { cards, schedule, priorityQueue }, error: null };
  } catch (e) {
    console.error('[getAdvisorDashboard]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
