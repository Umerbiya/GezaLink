'use server';

import { prisma } from '@Gezalink/database';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { getCallCenterWorkstation } from './call-center-hub';
import { getAdvisorOfferQueue } from './offers';
import { getGhostOfferQueue } from './ghost-offers';
import { getListerVerificationQueue } from './lister-verification';
import {
  type SlaState,
  offerSlaStateFromBucket,
  listerChaseSlaState,
  callbackWarningCutoff,
  leadSlaState,
} from './call-center-sla';

/**
 * Call Center dashboard reads (Phase 5 — docs/callcenter/
 * sep_25_implementationplan.md §5 Phase 5, scope items 3–4). Everything the
 * `/admin/call-center/overview` route needs beyond the existing banner
 * (getCallCenterWorkstation, unchanged): the §1.3 Normal/Warning/Breached
 * matrix, "My Active Intake", and the Recent Activity timeline.
 *
 * NOTHING HERE IS A NEW TABLE. The matrix reuses the same five already-shipped
 * queue reads the unified inbox (call-center-inbox.ts) reads from — one
 * grouped query per kind, per §5 Phase 5's own words — bucketed through
 * call-center-sla.ts's shared vocabulary rather than a sixth formula. Recent
 * Activity is a filtered read over AuditLog, which already carries every one
 * of these events (§2.8 rejected a generic CRM Activity table; this is the
 * same "read, don't build" posture getCustomerCaseSummary already applies to
 * a customer's own history, aimed at a shift instead of a person).
 */

/** Mirrors HUB_ROLES in call-center-hub.ts / call-center-inbox.ts. */
const HUB_ROLES = ['super_admin', 'call_center_agent'];

// ── §1.3 SLA matrix ──────────────────────────────────────────────────────────

export type SlaMatrixKind = 'attempt' | 'request' | 'offer' | 'ghost' | 'lister_chase' | 'callback';

export interface SlaMatrixRow {
  kind: SlaMatrixKind;
  label: string;
  normal: number;
  warning: number;
  breached: number;
}

function bucketStates(states: SlaState[]): { normal: number; warning: number; breached: number } {
  const out = { normal: 0, warning: 0, breached: 0 };
  for (const s of states) out[s] += 1;
  return out;
}

export async function getCallCenterSlaMatrix(): Promise<ServerActionResult<SlaMatrixRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !HUB_ROLES.includes(actor.role)) return err('UNAUTHORIZED', 'Call Center only.');

  const [workstationRes, offersRes, ghostRes, listerRes] = await Promise.all([
    // attempts/requests reuse the banner's own counts — recomputing their
    // cutoffs a second time here would be exactly the duplication Phase 5
    // exists to remove.
    getCallCenterWorkstation(),
    getAdvisorOfferQueue(),
    getGhostOfferQueue(),
    getListerVerificationQueue(),
  ]);
  if (workstationRes.error || !workstationRes.data) {
    return { data: null, error: workstationRes.error ?? appError('INTERNAL', 'Failed to load the SLA matrix.') };
  }
  const { counts, sla } = workstationRes.data;

  const offerStates = (offersRes.data ?? []).map((o) => offerSlaStateFromBucket(o.priority.bucket));
  // Ghost has no threshold to import (see call-center-sla.ts's file header) —
  // this is the SAME ladder-position logic call-center-inbox.ts's fromGhost
  // uses, read off the queue's own bounded fetch rather than a fresh query.
  const ghostStates: SlaState[] = (ghostRes.data ?? []).map((g) =>
    g.attempts_remaining === 0 ? 'breached' : g.call_attempts > 0 ? 'warning' : 'normal',
  );
  const listerStates = (listerRes.data ?? []).map((t) =>
    listerChaseSlaState(new Date(t.sla_due_at), t.attempt_count),
  );

  // Callbacks: assigned, not pooled (callbacks.ts) — same scope
  // getCallCenterWorkstation's own callbacksOverdue count uses.
  const now = new Date();
  const callbackScope = actor.role === 'super_admin' ? {} : { assigned_to_id: actor.id };
  const [callbackBreached, callbackWarningCount, callbackTotal] = await Promise.all([
    prisma.callback.count({ where: { status: 'scheduled', due_at: { lt: now }, ...callbackScope } }),
    prisma.callback.count({
      where: { status: 'scheduled', due_at: { gte: now, lte: callbackWarningCutoff(now) }, ...callbackScope },
    }),
    prisma.callback.count({ where: { status: 'scheduled', ...callbackScope } }),
  ]);

  return ok([
    {
      kind: 'attempt', label: 'Call Requests',
      normal: counts.attempts - sla.attemptsExpiring, warning: sla.attemptsExpiring, breached: 0,
    },
    {
      kind: 'request', label: 'Find Me',
      normal: counts.requests - sla.requestsAging, warning: sla.requestsAging, breached: 0,
    },
    { kind: 'offer', label: 'Offers', ...bucketStates(offerStates) },
    { kind: 'ghost', label: 'Ghost Offers', ...bucketStates(ghostStates) },
    { kind: 'lister_chase', label: 'Lister Chase', ...bucketStates(listerStates) },
    {
      kind: 'callback', label: 'Callbacks',
      normal: Math.max(0, callbackTotal - callbackWarningCount - callbackBreached),
      warning: callbackWarningCount,
      breached: callbackBreached,
    },
  ]);
}

// ── My Active Intake ─────────────────────────────────────────────────────────

/**
 * Statuses that still count as "this agent's" — the moment a lead reaches
 * `converted` or `archived` it is closed pipeline, matching the same
 * `status: { notIn: ['converted', 'archived'] }` clause runSlaBreachCron
 * itself uses (cron/sla-breach.ts) to decide what is still worth escalating.
 */
const ACTIVE_LEAD_STATUSES = [
  'new', 'unlocked', 'contacted', 'qualified',
  'availability_confirmed', 'showing_scheduled', 'negotiating',
] as const;

const MY_INTAKE_CAP = 50;

export interface MyActiveIntakeRow {
  id: string;
  customer: string;
  listing: string;
  status: string;
  sla_state: SlaState;
  qualified_at: Date | null;
  href: string;
}

/**
 * §2.7 mechanism 5's real gap: an escalated lead is tracked (`sla_due_at` /
 * `sla_breached` / `escalated_at`, cron-swept) but was invisible anywhere a
 * call-center agent actually looks — only SubCity/City Admin dashboards
 * render it (LeadsTable.tsx). A call_center_agent doesn't OWN a lead after
 * qualification (ownership moves to the advisor, §5 "no arbitrary status
 * buttons"), so "leads I'm working" here means leads THIS agent personally
 * qualified (`qualified_by_id`) that haven't yet closed — the one durable
 * fingerprint a call-center agent leaves on a Lead row.
 */
export async function getMyActiveIntake(): Promise<ServerActionResult<MyActiveIntakeRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !HUB_ROLES.includes(actor.role)) return err('UNAUTHORIZED', 'Call Center only.');

  try {
    const leads = await prisma.lead.findMany({
      where: {
        qualified_by_id: actor.id,
        status: { in: [...ACTIVE_LEAD_STATUSES] },
      },
      orderBy: [{ sla_breached: 'desc' }, { sla_due_at: 'asc' }],
      take: MY_INTAKE_CAP,
      select: {
        id: true, status: true, sla_due_at: true, sla_breached: true, qualified_at: true,
        prospect_name: true,
        customer_identity: { select: { profile: { select: { full_name: true } } } },
        listing: { select: { title: true } },
      },
    });

    const rows: MyActiveIntakeRow[] = leads.map((l) => ({
      id: l.id,
      customer: l.customer_identity?.profile?.full_name ?? l.prospect_name,
      listing: l.listing.title,
      status: l.status,
      sla_state: leadSlaState({ sla_due_at: l.sla_due_at, sla_breached: l.sla_breached }),
      qualified_at: l.qualified_at,
      href: `/admin/call-center/lead/${l.id}`,
    }));

    // The SQL order only separates breached-vs-not; finish the ordering in JS
    // so `warning` sorts ahead of `normal` too, through the same three-value
    // vocabulary the matrix above uses rather than a raw column order.
    const WEIGHT: Record<SlaState, number> = { breached: 0, warning: 1, normal: 2 };
    rows.sort((a, b) => WEIGHT[a.sla_state] - WEIGHT[b.sla_state]);

    return ok(rows);
  } catch (e) {
    console.error('[getMyActiveIntake]', e);
    return err('INTERNAL', 'Failed to load your active intake.');
  }
}

// ── Recent Activity ──────────────────────────────────────────────────────────

/**
 * Every AuditLog `action` a call-center screen itself emits, EXCLUDING the
 * generic `status_change` (see below) and excluding actions other surfaces
 * also emit under the same name for unrelated entities — `lead_closed` is the
 * one exception, deliberately kept: it fires from every closing path (§5
 * Phase 5, and the schema's own comment on Lead.closure_reason), and actor
 * scoping below already limits it to closes THIS agent performed.
 */
const RECENT_ACTIVITY_ACTIONS = [
  'contact_attempt_converted',
  'contact_attempt_marked_unreachable',
  'lead_qualified',
  'lead_closed',
  'lead_advisor_reassigned',
  'property_request_matched',
  'property_request_closed',
  'property_request_created',
  'property_request_created_from_interaction',
  'offer_ghost_expired',
  'callback_scheduled',
  'callback_completed',
  'callback_rescheduled',
  'callback_missed',
] as const;

/**
 * `status_change` is reused across the whole app (listing edits, dispute
 * status, showing outcomes…), so it is only admitted here for the two
 * entities whose ONLY writer of that action is a call-center dial log
 * (logListerVerificationAttempt, logCallbackCallAttempt) — never a bare
 * `entity_type: 'lead'`/`'listing'` filter, which would also pull in
 * unrelated admin actions that happen to share the action name.
 */
const RECENT_ACTIVITY_STATUS_CHANGE_ENTITIES = ['lister_verification_task', 'callback'] as const;

const ACTIVITY_LABELS: Record<string, string> = {
  contact_attempt_converted: 'Converted a call request to a lead',
  contact_attempt_marked_unreachable: 'Marked a call request unreachable',
  lead_qualified: 'Qualified a lead',
  lead_closed: 'Closed a lead',
  lead_advisor_reassigned: "Reassigned a lead's advisor",
  property_request_matched: 'Matched a find-me brief',
  property_request_closed: 'Closed a find-me brief',
  property_request_created: 'Filed a find-me brief',
  property_request_created_from_interaction: 'Bridged an interaction to a find-me brief',
  offer_ghost_expired: 'Exited a ghosted offer',
  callback_scheduled: 'Scheduled a callback',
  callback_completed: 'Completed a callback',
  callback_rescheduled: 'Rescheduled a callback',
  callback_missed: 'Marked a callback unreachable',
  status_change: 'Logged a call',
};

const RECENT_ACTIVITY_CAP = 40;

export interface RecentActivityRow {
  id: string;
  action: string;
  label: string;
  note: string | null;
  at: Date;
  actor_name: string | null;
}

export async function getCallCenterRecentActivity(): Promise<ServerActionResult<RecentActivityRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !HUB_ROLES.includes(actor.role)) return err('UNAUTHORIZED', 'Call Center only.');

  // Platform-wide for super_admin (oversight of the whole shift, same as
  // every other actor-scoped read in this file); this actor's own rows
  // otherwise.
  const actorScope = actor.role === 'super_admin' ? {} : { actor_id: actor.id };

  try {
    const rows = await prisma.auditLog.findMany({
      where: {
        ...actorScope,
        OR: [
          { action: { in: [...RECENT_ACTIVITY_ACTIONS] } },
          { action: 'status_change', entity_type: { in: [...RECENT_ACTIVITY_STATUS_CHANGE_ENTITIES] } },
        ],
      },
      orderBy: { created_at: 'desc' },
      take: RECENT_ACTIVITY_CAP,
      select: { id: true, action: true, note: true, created_at: true, actor_id: true },
    });

    // AuditLog.actor_id is an SQL-only FK (no Prisma relation, same posture as
    // Lead.qualified_by_id) — resolve names with one bounded lookup rather
    // than a per-row query.
    const actorIds = [...new Set(rows.map((r) => r.actor_id).filter((id): id is string => !!id))];
    const actors = actorIds.length
      ? await prisma.profile.findMany({ where: { id: { in: actorIds } }, select: { id: true, full_name: true } })
      : [];
    const nameById = new Map(actors.map((a) => [a.id, a.full_name]));

    return ok(
      rows.map((r) => ({
        id: r.id,
        action: r.action,
        label: ACTIVITY_LABELS[r.action] ?? r.action,
        note: r.note,
        at: r.created_at,
        actor_name: r.actor_id ? (nameById.get(r.actor_id) ?? null) : null,
      })),
    );
  } catch (e) {
    console.error('[getCallCenterRecentActivity]', e);
    return err('INTERNAL', 'Failed to load recent activity.');
  }
}
