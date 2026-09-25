'use server';

import { prisma } from '@Gezalink/database';

import { ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { getCallbackQueue } from './callbacks';

/**
 * My Tasks (Phase 6 — docs/callcenter/sep_25_implementationplan.md §5 Phase 6,
 * scope item 2). "What is on my plate" — seven buckets, every one assembled
 * from a predicate that ALREADY exists somewhere in the call-center schema
 * (§5 Phase 6's own words: "assembled from existing predicates"). Nothing here
 * is a new table, a new column, or a new status — it is seven different reads
 * over columns Phases 0–5 already wrote.
 *
 * A PERSONAL WORKLIST, NOT AN OVERSIGHT DASHBOARD — so every bucket is scoped
 * to THIS actor's own fingerprint on a row, the same posture
 * getMyActiveIntake (call-center-dashboard.ts, Phase 5) already takes for
 * "leads I qualified": even a super_admin sees only their OWN open work here,
 * never a platform-wide list — that oversight need is already served by the
 * five queues and the SLA matrix. `callbacks_due` is the one bucket that
 * reuses `getCallbackQueue()` outright rather than re-deriving its scope, and
 * so inherits that function's own super_admin-sees-everyone posture — reusing
 * an existing predicate outright, per this phase's own instruction, rather
 * than forking a second, personal-only variant of it.
 *
 * ADVISORS NEVER REACH THIS FILE. `/admin/call-center/tasks` is
 * call_center_agent + super_admin only (§8.2 0.6 of the plan: "an advisor
 * worklist belongs on the advisor surface, not inside call-center hub chrome
 * they cannot render") — mirrors HUB_ROLES in call-center-hub.ts exactly.
 */

const ROLES = ['super_admin', 'call_center_agent'];

async function cityIdsForActor(actor: { id: string; role: string }): Promise<string[] | null> {
  if (actor.role !== 'call_center_agent') return null;
  const rows = await prisma.callCenterAssignment.findMany({
    where: { profile_id: actor.id },
    select: { city_id: true },
  });
  return rows.map((r) => r.city_id);
}

/** Every non-terminal Lead status, matching runSlaBreachCron's own clause. */
const OPEN_LEAD_STATUSES = [
  'new', 'unlocked', 'contacted', 'qualified',
  'availability_confirmed', 'showing_scheduled', 'negotiating',
] as const;
/** Lead.status values that still need qualifying (before the Stage-4 gate). */
const UNQUALIFIED_LEAD_STATUSES = ['new', 'unlocked', 'contacted'] as const;

const BUCKET_CAP = 50;

export interface TaskRow {
  id: string;
  label: string;
  detail: string;
  at: Date;
  href: string;
}

export interface MyTasksSummary {
  qualification_pending: TaskRow[];
  callbacks_due: TaskRow[];
  unreachable_followups: TaskRow[];
  missing_contact_details: TaskRow[];
  advisor_assignment_pending: TaskRow[];
  offer_verification: TaskRow[];
  escalations: TaskRow[];
}

export async function getMyCallCenterTasks(): Promise<ServerActionResult<MyTasksSummary>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) return err('UNAUTHORIZED', 'Call Center only.');

  try {
    const cityIds = await cityIdsForActor(actor);
    const listingScope = cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {};
    const offerScope = actor.role === 'super_admin' ? { assigned_advisor_id: { not: null } } : { assigned_advisor_id: actor.id };

    // ListerVerificationTask.offer_id is FK-enforced in SQL only (no Prisma
    // relation — see the model's own comment), so "my offers" is resolved as a
    // plain id list first, then matched against the scalar column below.
    const myOfferIds = (await prisma.offer.findMany({ where: offerScope, select: { id: true } })).map((o) => o.id);

    const [
      qualificationLeads,
      callbackQueueRes,
      unreachableAudit,
      missingContactAttempts,
      advisorPendingLeads,
      offerVerificationTasks,
      escalatedLeads,
    ] = await Promise.all([
      // 1. Qualification pending — a Lead I converted from a call request that
      // hasn't reached `qualified` yet. Reached via the reverse relation on
      // ContactAttempt rather than a converted_by_id column on Lead itself
      // (Lead has none — see contact-attempts.ts).
      prisma.lead.findMany({
        where: { status: { in: [...UNQUALIFIED_LEAD_STATUSES] }, contact_attempts: { some: { converted_by_id: actor.id } } },
        orderBy: { created_at: 'asc' },
        take: BUCKET_CAP,
        select: { id: true, status: true, prospect_name: true, created_at: true, listing: { select: { title: true } } },
      }),
      getCallbackQueue(),
      // 2. Unreachable follow-ups — attempts I personally gave up on (the
      // marking agent lives only on the AuditLog row, per markContactAttemptUnreachable)
      // that are still sitting `unreachable` — i.e. nobody has scheduled a
      // callback or otherwise moved them on since.
      prisma.auditLog.findMany({
        where: { action: 'contact_attempt_marked_unreachable', actor_id: actor.id },
        orderBy: { created_at: 'desc' },
        take: BUCKET_CAP,
        select: { entity_id: true, created_at: true },
      }),
      // 3. Missing contact details — pooled, city-scoped (an unresolved
      // identity belongs to whichever agent picks the attempt up next, not to
      // one agent by name), matching how the Call Requests queue itself is
      // pooled rather than assigned.
      prisma.contactAttempt.findMany({
        where: { status: 'pending', customer_identity_id: null, ...listingScope },
        orderBy: { created_at: 'asc' },
        take: BUCKET_CAP,
        select: { id: true, created_at: true, listing: { select: { title: true } } },
      }),
      // 4. Advisor assignment pending — a lead I qualified that should have an
      // owning advisor (resolveOwningAdvisorId runs at qualification) but
      // doesn't — a genuine gap, not the normal pre-qualification state.
      prisma.lead.findMany({
        where: {
          qualified_by_id: actor.id,
          owning_advisor_id: null,
          status: { in: [...OPEN_LEAD_STATUSES] },
        },
        orderBy: { qualified_at: 'asc' },
        take: BUCKET_CAP,
        select: { id: true, status: true, prospect_name: true, qualified_at: true, listing: { select: { title: true } } },
      }),
      // 5. Offer verification — an offer I advise has ghosted and is now
      // waiting on a lister-verification chase before it can move again.
      myOfferIds.length
        ? prisma.listerVerificationTask.findMany({
            where: { status: 'open', trigger: 'ghost_ladder', offer_id: { in: myOfferIds } },
            orderBy: { sla_due_at: 'asc' },
            take: BUCKET_CAP,
            select: { id: true, sla_due_at: true, listing: { select: { title: true } } },
          })
        : Promise.resolve([]),
      // 6. Escalations — Mechanism 5 (call-center-sla.ts) made visible: a lead
      // I qualified that the SLA-breach cron has since escalated.
      prisma.lead.findMany({
        where: {
          qualified_by_id: actor.id,
          escalated_at: { not: null },
          status: { in: [...OPEN_LEAD_STATUSES] },
        },
        orderBy: { escalated_at: 'asc' },
        take: BUCKET_CAP,
        select: { id: true, status: true, prospect_name: true, escalated_at: true, listing: { select: { title: true } } },
      }),
    ]);

    // Resolve bucket 2's attempt rows now that we have the entity ids, filtered
    // to attempts still sitting `unreachable` — one still SUPERSEDED by a
    // subsequent conversion or a scheduled callback is no longer "my
    // follow-up", it is done.
    const unreachableIds = unreachableAudit.map((a) => a.entity_id);
    const unreachableAttempts = unreachableIds.length
      ? await prisma.contactAttempt.findMany({
          where: { id: { in: unreachableIds }, status: 'unreachable' },
          select: { id: true, listing: { select: { title: true } } },
        })
      : [];
    const unreachableById = new Map(unreachableAttempts.map((a) => [a.id, a]));
    const unreachableAtById = new Map(unreachableAudit.map((a) => [a.entity_id, a.created_at]));

    if (callbackQueueRes.error) {
      return { data: null, error: callbackQueueRes.error };
    }
    const callbacksDue = [...callbackQueueRes.data!.overdue, ...callbackQueueRes.data!.due_now];

    return ok({
      qualification_pending: qualificationLeads.map((l) => ({
        id: l.id,
        label: l.prospect_name,
        detail: `${l.listing.title} · ${l.status.replace(/_/g, ' ')}`,
        at: l.created_at,
        href: `/admin/call-center/lead/${l.id}`,
      })),
      callbacks_due: callbacksDue.map((c) => ({
        id: c.id,
        label: c.customer,
        detail: `${c.reason_label} · due ${c.due_at.toLocaleString()}`,
        at: c.due_at,
        href: '/admin/call-center/callbacks',
      })),
      unreachable_followups: unreachableIds
        .filter((id) => unreachableById.has(id))
        .map((id) => ({
          id,
          label: unreachableById.get(id)!.listing.title,
          detail: 'Marked unreachable — no callback scheduled since',
          at: unreachableAtById.get(id)!,
          href: `/admin/call-center/${id}`,
        })),
      missing_contact_details: missingContactAttempts.map((a) => ({
        id: a.id,
        label: a.listing.title,
        detail: 'No phone/WhatsApp/Telegram captured yet',
        at: a.created_at,
        href: `/admin/call-center/${a.id}`,
      })),
      advisor_assignment_pending: advisorPendingLeads.map((l) => ({
        id: l.id,
        label: l.prospect_name,
        detail: `${l.listing.title} · ${l.status.replace(/_/g, ' ')} with no advisor`,
        at: l.qualified_at ?? new Date(0),
        href: `/admin/call-center/lead/${l.id}`,
      })),
      offer_verification: offerVerificationTasks.map((t) => ({
        id: t.id,
        label: t.listing.title,
        detail: 'Ghosted offer awaiting lister verification',
        at: t.sla_due_at,
        href: `/admin/call-center/lister-verification#lister-row-${t.id}`,
      })),
      escalations: escalatedLeads.map((l) => ({
        id: l.id,
        label: l.prospect_name,
        detail: `${l.listing.title} · ${l.status.replace(/_/g, ' ')} · escalated`,
        at: l.escalated_at ?? new Date(0),
        href: `/admin/call-center/lead/${l.id}`,
      })),
    });
  } catch (e) {
    console.error('[getMyCallCenterTasks]', e);
    return err('INTERNAL', 'Failed to load your tasks.');
  }
}
