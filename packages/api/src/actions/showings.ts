'use server';
/**
 * Server Actions for showings (implementation plan Stage 2, Phase 2.6): booking,
 * executor reassignment, reschedule, cancel, execution (start → verify → complete
 * / no-show), bypass, the oversight reads and the actor's own calendar.
 *
 * Same six steps, in the same order, as `actions/advisor.ts` (stage-2.md §2.1
 * architecture rule 1): resolve the actor; refuse blocked staff on a **write**;
 * ask the matrix (`couldAct` here — a thin wrapper does not know the row yet —
 * and `can` against the real showing inside the domain function); call the domain
 * function; revalidate; return `ServerActionResult<T>`.
 *
 * Execution actions (`startShowing`, `verifyShowingCode`, `completeShowing`,
 * `markNoShow`) call the same SQL partner-app calls, through the domain layer.
 * `super_admin` is refused by the matrix (`showing.start … NEVER`) *and* by
 * `_require_showing_executor` in SQL.
 *
 * The booking SMS is sent here, post-commit: the domain layer cannot import
 * `notifications.ts` (it carries `'use server'` and `next/cache`), so
 * `bookShowing` returns what to send and this wrapper sends it, swallowing its
 * own errors so a provider hiccup never fails a booked showing.
 *
 * Domain types are imported, not re-exported: a `'use server'` module may export
 * only async functions.
 */

import { revalidatePath } from 'next/cache';

import { type ServerActionResult } from '../errors';
import { dispatchNotification } from '../notifications';
import { assertActiveAssignment } from '../session-security';
import { couldAct, resolveActor } from '../domain';
import { domainFailure } from '../domain/errors';
import {
  blockMySlot as blockMySlotDomain,
  bookShowing as bookShowingDomain,
  cancelShowing as cancelShowingDomain,
  completeShowing as completeShowingDomain,
  flagBypass as flagBypassDomain,
  getBookingContext as getBookingContextDomain,
  getExecutorCandidates as getExecutorCandidatesDomain,
  getMyShowingsToConduct as getMyShowingsToConductDomain,
  getShowingDetail as getShowingDetailDomain,
  getShowingWorkspace as getShowingWorkspaceDomain,
  getShowings as getShowingsDomain,
  markNoShow as markNoShowDomain,
  reassignShowingExecutor as reassignShowingExecutorDomain,
  rescheduleShowing as rescheduleShowingDomain,
  startShowing as startShowingDomain,
  unblockMySlot as unblockMySlotDomain,
  verifyShowingCode as verifyShowingCodeDomain,
  type BlockType,
  type BookShowingResult,
  type BookingContext,
  type CompleteShowingResult,
  type ExecutorCandidate,
  type ReassignExecutorResult,
  type ShowingFilters,
  type ShowingOutcomeInput,
  type ShowingRow,
  type ShowingWorkspace,
  type StaffCancelReason,
  type StartShowingResult,
} from '../domain/showings';

/** Pages a showing write can change (Stage 3 replaces the legacy ones). */
function revalidateShowing(showingId?: string | null): void {
  revalidatePath('/admin/showings');
  revalidatePath('/admin/schedule');
  revalidatePath('/admin/advisor');
  if (showingId) {
    revalidatePath(`/admin/showings/${showingId}`);
    revalidatePath(`/admin/schedule/showings/${showingId}`);
  }
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

export async function getExecutorCandidates(
  requirementId: string,
  listingId: string,
): Promise<ServerActionResult<ExecutorCandidate[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'showing.book') && !couldAct(actor, 'showing.assign_executor')) {
    return domainFailure(new Error('forbidden'), 'getExecutorCandidates');
  }
  try {
    return { data: await getExecutorCandidatesDomain(requirementId, listingId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getExecutorCandidates');
  }
}

export async function getBookingContext(
  requirementId: string,
  listingId: string,
  executorId: string,
): Promise<ServerActionResult<BookingContext>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'showing.book')) return domainFailure(new Error('forbidden'), 'getBookingContext');
  try {
    return { data: await getBookingContextDomain(requirementId, listingId, executorId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getBookingContext');
  }
}

export async function bookShowing(
  requirementId: string,
  listingId: string,
  executorId: string,
  slotKey: string,
): Promise<ServerActionResult<Omit<BookShowingResult, 'sms'>>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.book')) return domainFailure(new Error('forbidden'), 'bookShowing');
  try {
    const { sms, ...result } = await bookShowingDomain(requirementId, listingId, executorId, slotKey, actor);

    // Post-commit and best-effort: the booking stands whatever the gateway does.
    try {
      const base = { channel: 'sms' as const, vars: sms.vars, entity_type: 'showing_request', entity_id: result.showingId };
      if (sms.executorPhone) {
        await dispatchNotification({ ...base, template: 'showing_scheduled_rep', recipient: sms.executorPhone });
      }
      if (sms.customerPhone) {
        await dispatchNotification({ ...base, template: 'showing_scheduled_tenant', recipient: sms.customerPhone });
      }
    } catch (notifyErr) {
      console.error('[bookShowing] notification dispatch failed', notifyErr);
    }

    revalidateShowing(result.showingId);
    revalidatePath(`/admin/requirements/${requirementId}`);
    return { data: result, error: null };
  } catch (e) {
    return domainFailure(e, 'bookShowing');
  }
}

// ---------------------------------------------------------------------------
// Reassign / reschedule / cancel
// ---------------------------------------------------------------------------

export async function reassignShowingExecutor(
  showingId: string,
  executorId: string,
  slotKey?: string | null,
): Promise<ServerActionResult<ReassignExecutorResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.assign_executor')) return domainFailure(new Error('forbidden'), 'reassignShowingExecutor');
  try {
    const data = await reassignShowingExecutorDomain(showingId, executorId, slotKey, actor);
    revalidateShowing(showingId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'reassignShowingExecutor');
  }
}

export async function rescheduleShowing(
  showingId: string,
  slotKey: string,
): Promise<ServerActionResult<{ showingId: string; scheduledAt: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.reschedule')) return domainFailure(new Error('forbidden'), 'rescheduleShowing');
  try {
    const { sms, ...result } = await rescheduleShowingDomain(showingId, slotKey, actor);

    // Post-commit and best-effort, like the booking SMS.
    try {
      const base = { channel: 'sms' as const, vars: sms.vars, entity_type: 'showing_request', entity_id: showingId };
      if (sms.executorPhone) {
        await dispatchNotification({ ...base, template: 'showing_rescheduled_rep', recipient: sms.executorPhone });
      }
      if (sms.customerPhone) {
        await dispatchNotification({ ...base, template: 'showing_rescheduled_tenant', recipient: sms.customerPhone });
      }
    } catch (notifyErr) {
      console.error('[rescheduleShowing] notification dispatch failed', notifyErr);
    }

    revalidateShowing(showingId);
    return { data: result, error: null };
  } catch (e) {
    return domainFailure(e, 'rescheduleShowing');
  }
}

export async function cancelShowing(
  showingId: string,
  reason: StaffCancelReason,
  note?: string | null,
): Promise<ServerActionResult<{ showingId: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.cancel')) return domainFailure(new Error('forbidden'), 'cancelShowing');
  try {
    const data = await cancelShowingDomain(showingId, reason, note, actor);
    revalidateShowing(showingId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'cancelShowing');
  }
}

export async function flagBypass(showingId: string, note: string): Promise<ServerActionResult<{ showingId: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.flag_bypass')) return domainFailure(new Error('forbidden'), 'flagBypass');
  try {
    const data = await flagBypassDomain(showingId, note, actor);
    revalidateShowing(showingId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'flagBypass');
  }
}

// ---------------------------------------------------------------------------
// Execution — the executor, whatever their role
// ---------------------------------------------------------------------------

export async function startShowing(
  showingId: string,
  lat: number | null,
  lng: number | null,
): Promise<ServerActionResult<StartShowingResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.start')) return domainFailure(new Error('not_executor'), 'startShowing');
  try {
    const data = await startShowingDomain(showingId, lat, lng, actor);
    revalidateShowing(showingId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'startShowing');
  }
}

export async function verifyShowingCode(showingId: string, code: string): Promise<ServerActionResult<{ verified: true }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.verify_otp')) return domainFailure(new Error('not_executor'), 'verifyShowingCode');
  try {
    const data = await verifyShowingCodeDomain(showingId, code, actor);
    revalidateShowing(showingId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'verifyShowingCode');
  }
}

export async function completeShowing(
  showingId: string,
  outcome: ShowingOutcomeInput,
  note?: string | null,
): Promise<ServerActionResult<CompleteShowingResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.complete')) return domainFailure(new Error('not_executor'), 'completeShowing');
  try {
    const data = await completeShowingDomain(showingId, outcome, note, actor);
    revalidateShowing(showingId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'completeShowing');
  }
}

export async function markNoShow(showingId: string, note: string): Promise<ServerActionResult<CompleteShowingResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'showing.no_show')) return domainFailure(new Error('not_executor'), 'markNoShow');
  try {
    const data = await markNoShowDomain(showingId, note, actor);
    revalidateShowing(showingId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'markNoShow');
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getShowings(filters?: ShowingFilters): Promise<ServerActionResult<ShowingRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'showing.read')) return domainFailure(new Error('forbidden'), 'getShowings');
  try {
    return { data: await getShowingsDomain(actor, filters), error: null };
  } catch (e) {
    return domainFailure(e, 'getShowings');
  }
}

export async function getShowingDetail(showingId: string): Promise<ServerActionResult<ShowingRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'showing.read')) return domainFailure(new Error('forbidden'), 'getShowingDetail');
  try {
    return { data: await getShowingDetailDomain(showingId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getShowingDetail');
  }
}

/**
 * One showing for its page: the oversight row, plus — for the assigned executor
 * only — the coordination details and the field controls' gate. The same read
 * backs `/admin/showings/[id]` and the field screen.
 */
export async function getShowingWorkspace(showingId: string): Promise<ServerActionResult<ShowingWorkspace>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'showing.read')) return domainFailure(new Error('forbidden'), 'getShowingWorkspace');
  try {
    return { data: await getShowingWorkspaceDomain(showingId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getShowingWorkspace');
  }
}

export async function getMyShowingsToConduct(): Promise<ServerActionResult<ShowingRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'showing.read')) return domainFailure(new Error('forbidden'), 'getMyShowingsToConduct');
  try {
    return { data: await getMyShowingsToConductDomain(actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getMyShowingsToConduct');
  }
}

// ---------------------------------------------------------------------------
// The actor's own calendar
// ---------------------------------------------------------------------------

export async function blockMySlot(
  date: string,
  slotIndex: number,
  type: BlockType,
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'calendar.manage_own')) return domainFailure(new Error('forbidden'), 'blockMySlot');
  try {
    const data = await blockMySlotDomain(date, slotIndex, type, actor);
    revalidatePath('/admin/schedule');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'blockMySlot');
  }
}

export async function unblockMySlot(slotId: string): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'calendar.manage_own')) return domainFailure(new Error('forbidden'), 'unblockMySlot');
  try {
    const data = await unblockMySlotDomain(slotId, actor);
    revalidatePath('/admin/schedule');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'unblockMySlot');
  }
}
