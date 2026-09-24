'use server';

import { prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { validateCallLog } from './call-disposition';

/**
 * §3 Lister Verification Task queue (Phase 6). The call-center surface for the
 * distinct job of chasing an unresponsive LISTER — separate from the Lead queue
 * (tenant interest) and the ghost OFFER queue (which drives an offer's state).
 * Fed by the ghost_ladder trigger (offer-expiry cron, when a ghost awaits the
 * owner) and the availability_check trigger (availability.ts). Platform-wide and
 * role-gated (not advisor-scoped), matching the ghost queue.
 *
 * Creation lives in lister-verification-core.ts so a cron and a server action can
 * both spawn tasks; this file is the read + resolve surface.
 */

const ROLES = ['call_center_agent', 'super_admin'];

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
  lead_id: string | null;
  created_at: string;
}

export async function getListerVerificationQueue(): Promise<ServerActionResult<ListerVerificationRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!ROLES.includes(actor.role)) return err('FORBIDDEN', 'Call center only.');

  const tasks = await prisma.listerVerificationTask.findMany({
    where: { status: 'open' },
    orderBy: { sla_due_at: 'asc' }, // closest to (or past) the chase deadline first
    take: 500,
    select: {
      id: true, trigger: true, attempt_count: true, sla_due_at: true,
      offer_id: true, lead_id: true, created_at: true,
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
      lead_id: t.lead_id,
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

  // Phase 6 (C5.2): a dial is now logged from the four outcomes rather than from
  // a mandatory sentence. `no answer` is the whole fact and needed none; demanding
  // one is what made agents skip logging the attempt at all.
  const call = validateCallLog({ disposition, note });
  if (!call.ok) return err('VALIDATION_ERROR', call.message);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const task = await tx.listerVerificationTask.findUnique({ where: { id: taskId }, select: { status: true } });
      if (!task) return { ok: false as const, error: appError('NOT_FOUND', 'Task not found.') };
      if (task.status !== 'open') return { ok: false as const, error: appError('CONFLICT', 'This task is already resolved.') };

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
    revalidatePath('/admin/call-center/lister-verification');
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

  try {
    const result = await prisma.$transaction(async (tx) => {
      const task = await tx.listerVerificationTask.findUnique({ where: { id: taskId }, select: { status: true, listing_id: true } });
      if (!task) return { ok: false as const, error: appError('NOT_FOUND', 'Task not found.') };
      if (task.status !== 'open') return { ok: false as const, error: appError('CONFLICT', 'This task is already resolved.') };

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
    revalidatePath('/admin/call-center/lister-verification');
    return ok(result.data);
  } catch (e) {
    console.error('[resolveListerVerificationTask]', e);
    return err('INTERNAL', 'Failed to resolve the task.');
  }
}
