'use server';

import { prisma, Prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { validateCallLog } from './call-disposition';
import { assertActiveAssignment } from './session-security';

/**
 *
 * Creation lives in lister-verification-core.ts so a cron and a server action can
 * both spawn tasks; this file is the read + resolve surface.
 */

// Phase 3 (advisor) — docs/advisor/sep_25_implementationplan.md §2.5, §4 Phase
// 3: "admit advisor to lister-verification.ts, scoped to their own cases."
// Scoping itself lives in getListerVerificationQueue / ensureTaskOwnership
// below, not here — this list just widens who may reach the file at all.
const ROLES = ['intake_agent', 'super_admin', 'advisor'];

/**
 * Ownership gate for a single task. An advisor owns a chase when it serves one of their
 * requirements, or chases a listing on the shortlist of one of their live requirements.
 * Always true for intake_agent/super_admin (the queue is platform-wide for them).
 */
async function ensureTaskOwnership(
  actor: { id: string; role: string },
  task: { requirement_id: string | null; listing_id: string },
): Promise<boolean> {
  if (actor.role !== 'advisor') return true;
  const mine = await advisorChaseScope(actor.id);
  return (!!task.requirement_id && mine.requirementIds.includes(task.requirement_id)) || mine.listingIds.includes(task.listing_id);
}

/** The requirements an advisor currently owns and the listings on their shortlists. */
async function advisorChaseScope(advisorId: string): Promise<{ requirementIds: string[]; listingIds: string[] }> {
  const reqs = await prisma.propertyRequirement.findMany({
    where: { current_advisor_id: advisorId, status: { in: ['new', 'qualifying', 'active', 'paused'] } },
    select: { id: true },
  });
  const requirementIds = reqs.map((r) => r.id);
  if (requirementIds.length === 0) return { requirementIds, listingIds: [] };
  const rows = await prisma.requirementListing.findMany({
    where: { requirement_id: { in: requirementIds } },
    select: { listing_id: true },
  });
  return { requirementIds, listingIds: [...new Set(rows.map((r) => r.listing_id))] };
}

export interface ListerVerificationRow {
  id: string;
  listing: { id: string; title: string; sub_city: string; city: string };
  /**
   * The lister to chase (Phase 6, C5.2) — broker for a broker-sourced listing,
   * else the owner. This queue's whole job is "dial the lister", and until now it
   * showed no number to dial, so the agent had to leave the screen to find one.
   */
  lister: { name: string; phone: string | null };
  trigger: string;
  attempt_count: number;
  sla_due_at: string;
  overdue: boolean;
  offer_id: string | null;
  requirement_id: string | null;
  created_at: string;
}

export async function getListerVerificationQueue(): Promise<ServerActionResult<ListerVerificationRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!ROLES.includes(actor.role)) return err('FORBIDDEN', 'Call center only.');

  // Platform-wide for intake_agent/super_admin; an advisor sees only chases touching a
  // requirement or a shortlisted listing they own.
  let where: Prisma.ListerVerificationTaskWhereInput = { status: 'open' };
  if (actor.role === 'advisor') {
    const mine = await advisorChaseScope(actor.id);
    if (mine.requirementIds.length === 0) return ok([]);
    where = {
      status: 'open',
      OR: [{ requirement_id: { in: mine.requirementIds } }, { listing_id: { in: mine.listingIds } }],
    };
  }

  const tasks = await prisma.listerVerificationTask.findMany({
    where,
    orderBy: { sla_due_at: 'asc' }, // closest to (or past) the chase deadline first
    take: 500,
    select: {
      id: true, trigger: true, attempt_count: true, sla_due_at: true,
      offer_id: true, requirement_id: true, created_at: true,
      listing: {
        select: {
          id: true, title: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          owner: { select: { full_name: true, phone_number: true } },
          local_broker: { select: { profile: { select: { full_name: true, phone_number: true } } } },
        },
      },
    },
  });

  const now = Date.now();
  return ok(
    tasks.map((t) => ({
      id: t.id,
      listing: { id: t.listing.id, title: t.listing.title, sub_city: t.listing.sub_city.name, city: t.listing.sub_city.city.name },
      lister: {
        name: (t.listing.local_broker?.profile ?? t.listing.owner).full_name,
        phone: (t.listing.local_broker?.profile ?? t.listing.owner).phone_number,
      },
      trigger: t.trigger,
      attempt_count: t.attempt_count,
      sla_due_at: t.sla_due_at.toISOString(),
      overdue: t.sla_due_at.getTime() < now,
      offer_id: t.offer_id,
      requirement_id: t.requirement_id,
      created_at: t.created_at.toISOString(),
    })),
  );
}

/**
 * Log a non-terminal chase dial. Increments the attempt count only — the task
 * stays open. Mirrors logGhostCallAttempt's count-from-one-source approach, but
 * on the task row, and takes the same four dispositions (Phase 6, C5.2).
 */
export async function logListerVerificationAttempt(
  taskId: string,
  disposition: unknown,
  note?: string | null,
): Promise<ServerActionResult<{ attempt_count: number }>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!ROLES.includes(actor.role)) return err('FORBIDDEN', 'Call center only.');

  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  // Phase 6 (C5.2): a dial is now logged from the four outcomes rather than from
  // a mandatory sentence. `no answer` is the whole fact and needed none; demanding
  // one is what made agents skip logging the attempt at all.
  const call = validateCallLog({ disposition, note });
  if (!call.ok) return err('VALIDATION_ERROR', call.message);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const task = await tx.listerVerificationTask.findUnique({ where: { id: taskId }, select: { status: true, requirement_id: true, listing_id: true } });
      if (!task) return { ok: false as const, error: appError('NOT_FOUND', 'Task not found.') };
      if (task.status !== 'open') return { ok: false as const, error: appError('CONFLICT', 'This task is already resolved.') };
      // Phase 3 (advisor) — a chase outside the actor's own cases reads as NOT_FOUND, matching
      // ensureCaseAccess's own convention elsewhere in the case workspace.
      if (!(await ensureTaskOwnership(actor, task))) return { ok: false as const, error: appError('NOT_FOUND', 'Task not found.') };

      const updated = await tx.listerVerificationTask.update({
        where: { id: taskId },
        data: { attempt_count: { increment: 1 } },
        select: { attempt_count: true },
      });
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'lister_verification_task',
          entity_id: taskId,
          actor_id: actor.id,
          new_value: { call_disposition: call.disposition },
          note: `Lister chase attempt #${updated.attempt_count}: ${call.description}`,
        },
      });
      return { ok: true as const, data: { attempt_count: updated.attempt_count } };
    });

    if (!result.ok) return { data: null, error: result.error };
    revalidatePath('/admin/lister-verification');
    revalidatePath('/admin/advisor/availability');
    return ok(result.data);
  } catch (e) {
    console.error('[logListerVerificationAttempt]', e);
    return err('INTERNAL', 'Failed to log the attempt.');
  }
}

export type ListerVerificationOutcome = 'confirmed_available' | 'confirmed_unavailable' | 'unreachable';

/**
 * Resolve a lister-verification chase. `confirmed_available` leaves the listing
 * as-is; `confirmed_unavailable` and `unreachable` flag the listing for
 * re-verification (a stale-inventory signal, §4) if not already flagged — the
 * same effect as the ghost terminal exit, without duplicating availability.ts's
 * status-setting.
 */
export async function resolveListerVerificationTask(
  taskId: string,
  outcome: ListerVerificationOutcome,
  note: string,
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!ROLES.includes(actor.role)) return err('FORBIDDEN', 'Call center only.');
  if (!['confirmed_available', 'confirmed_unavailable', 'unreachable'].includes(outcome)) {
    return err('VALIDATION_ERROR', 'Choose a valid outcome.');
  }
  if (!note?.trim()) return err('VALIDATION_ERROR', 'A resolution note is required.');

  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  try {
    const result = await prisma.$transaction(async (tx) => {
      const task = await tx.listerVerificationTask.findUnique({ where: { id: taskId }, select: { status: true, listing_id: true, requirement_id: true } });
      if (!task) return { ok: false as const, error: appError('NOT_FOUND', 'Task not found.') };
      if (task.status !== 'open') return { ok: false as const, error: appError('CONFLICT', 'This task is already resolved.') };
      if (!(await ensureTaskOwnership(actor, task))) return { ok: false as const, error: appError('NOT_FOUND', 'Task not found.') };

      await tx.listerVerificationTask.update({
        where: { id: taskId },
        data: { status: 'resolved', outcome, resolution_note: note.trim(), resolved_by_id: actor.id, resolved_at: new Date() },
      });

      if (outcome === 'confirmed_unavailable' || outcome === 'unreachable') {
        await tx.listing.updateMany({
          where: { id: task.listing_id, reverification_flagged_at: null },
          data: { reverification_flagged_at: new Date() },
        });
      }

      await tx.auditLog.create({
        data: {
          action: outcome === 'confirmed_available' ? 'availability_verified' : 'listing_flagged_reverification',
          entity_type: 'lister_verification_task',
          entity_id: taskId,
          actor_id: actor.id,
          new_value: { outcome },
          note: `Lister verification resolved (${outcome}): ${note.trim()}`,
        },
      });
      return { ok: true as const, data: { id: taskId } };
    });

    if (!result.ok) return { data: null, error: result.error };
    revalidatePath('/admin/lister-verification');
    revalidatePath('/admin/advisor/availability');
    return ok(result.data);
  } catch (e) {
    console.error('[resolveListerVerificationTask]', e);
    return err('INTERNAL', 'Failed to resolve the task.');
  }
}
