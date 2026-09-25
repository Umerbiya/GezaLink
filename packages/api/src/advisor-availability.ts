'use server';

/**
 * The advisor's availability workspace (Phase 3 —
 * docs/advisor/sep_25_implementationplan.md §2.5, §4 Phase 3). Redesigned from
 * the spec's property-queue shape into a union of two sources that already
 * exist, scoped to the advisor's own cases — there is no `AvailabilityCheck`
 * table and one must not be added (§2.5's own conclusion):
 *
 *   1. my cases at `Lead.status = 'qualified'` — "pending verification";
 *   2. open `ListerVerificationTask` rows on those cases' listings — "checking"
 *      or "unresponsive lister" once at least one dial has been logged.
 *
 * No availability-detail route, no `recheck_due_at`. Confirming or marking a
 * case unavailable stays an action on the case workspace itself
 * (AvailabilityStep, inside LeadWorkflow) — this queue only tells the advisor
 * which of their cases need that click next, and hands off the lister chase
 * itself to the (now advisor-scoped) lister-verification actions.
 */

import { prisma } from '@Gezalink/database';
import { err, ok, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { listerChaseSlaState, type SlaState } from './call-center-sla';

const ROLES = ['advisor'];

export type AvailabilityQueueState = 'pending_verification' | 'checking' | 'unresponsive_lister';

export interface AvailabilityQueueRow {
  leadId: string;
  prospectName: string;
  listing: { id: string; title: string; subCity: string };
  state: AvailabilityQueueState;
  sla: SlaState;
  /** Set only once a lister-verification task has opened on this case. */
  taskId: string | null;
  attemptCount: number | null;
  slaDueAt: string | null;
  since: string;
  /** The lister to dial — set only alongside taskId, mirrors getListerVerificationQueue's own lister resolution. */
  lister: { name: string; phone: string | null } | null;
}

export async function getAdvisorAvailabilityQueue(): Promise<ServerActionResult<AvailabilityQueueRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!ROLES.includes(actor.role)) return err('FORBIDDEN', 'Advisors only.');

  try {
    const leads = await prisma.lead.findMany({
      where: { owning_advisor_id: actor.id, status: 'qualified' },
      orderBy: { qualified_at: 'asc' },
      select: {
        id: true,
        prospect_name: true,
        qualified_at: true,
        created_at: true,
        listing_id: true,
        listing: { select: { id: true, title: true, sub_city: { select: { name: true } } } },
      },
    });
    if (leads.length === 0) return ok([]);

    const leadIds = leads.map((l) => l.id);
    const listingIds = [...new Set(leads.map((l) => l.listing_id))];

    // ListerVerificationTask.lead_id is a raw scalar column (no Prisma relation
    // — see the model's own schema comment), so the join is done here rather
    // than nested in the Lead query above.
    const tasks = await prisma.listerVerificationTask.findMany({
      where: { status: 'open', OR: [{ lead_id: { in: leadIds } }, { listing_id: { in: listingIds } }] },
      select: {
        id: true, lead_id: true, listing_id: true, attempt_count: true, sla_due_at: true,
        listing: {
          select: {
            owner: { select: { full_name: true, phone_number: true } },
            local_broker: { select: { profile: { select: { full_name: true, phone_number: true } } } },
          },
        },
      },
    });
    const taskByLead = new Map(tasks.filter((t) => t.lead_id).map((t) => [t.lead_id as string, t]));
    const taskByListing = new Map(tasks.map((t) => [t.listing_id, t]));

    const now = new Date();
    const rows: AvailabilityQueueRow[] = leads.map((l) => {
      const task = taskByLead.get(l.id) ?? taskByListing.get(l.listing_id) ?? null;
      const state: AvailabilityQueueState = !task
        ? 'pending_verification'
        : task.attempt_count > 0
          ? 'unresponsive_lister'
          : 'checking';
      return {
        leadId: l.id,
        prospectName: l.prospect_name,
        listing: { id: l.listing.id, title: l.listing.title, subCity: l.listing.sub_city.name },
        state,
        sla: task ? listerChaseSlaState(task.sla_due_at, task.attempt_count, now) : 'normal',
        taskId: task?.id ?? null,
        attemptCount: task?.attempt_count ?? null,
        slaDueAt: task?.sla_due_at.toISOString() ?? null,
        since: (l.qualified_at ?? l.created_at).toISOString(),
        lister: task
          ? {
              name: (task.listing.local_broker?.profile ?? task.listing.owner).full_name,
              phone: (task.listing.local_broker?.profile ?? task.listing.owner).phone_number,
            }
          : null,
      };
    });

    return ok(rows);
  } catch (e) {
    console.error('[getAdvisorAvailabilityQueue]', e);
    return err('INTERNAL', 'Failed to load the availability queue.');
  }
}
