import type { MessageKey } from '@/i18n/messages';
import type {
  AppointmentCancelReason,
  AppointmentRawStatus,
  AppointmentStatus,
} from '@/types/appointment';

/**
 * Pure showing-status logic: mapping the server's row to the app's v2 vocabulary, the stepper
 * milestones, and why a viewing was cancelled. Kept apart from `appointment-status.ts` (which
 * binds statuses to icons and badge tones) so it has no UI imports and runs under plain jest.
 */

/**
 * Tenant-facing milestones for the progress stepper — cancelled / missed appointments
 * don't use it. `in_progress` has no node of its own; it folds into the `confirmed`
 * milestone (the precise "In progress" label still shows in the status hero).
 */
export const appointmentStageOrder: readonly AppointmentRawStatus[] = ['requested', 'confirmed', 'completed'];

/**
 * Resolves any raw server status to its index in `appointmentStageOrder`, so statuses
 * that share a milestone (e.g. `in_progress` → `confirmed`) still light up the stepper.
 * Returns -1 for stages that don't belong on the stepper (cancelled / missed).
 */
export function appointmentStageIndex(status: AppointmentRawStatus): number {
  switch (status) {
    case 'in_progress':
      return appointmentStageOrder.indexOf('confirmed');
    default:
      return appointmentStageOrder.indexOf(status);
  }
}

/** The visit ended without taking place — cancelled by someone, or the customer missed it. */
export function isCancelledStage(status: AppointmentRawStatus): boolean {
  return status === 'cancelled' || status === 'no_show';
}

/** Copy key explaining *why* a cancelled showing was cancelled, or null for the generic text. */
export function cancelReasonKey(reason: AppointmentCancelReason | null): MessageKey | null {
  switch (reason) {
    case 'customer_cancelled':
    case 'owner_cancelled':
    case 'executor_unavailable':
    case 'listing_unavailable':
    case 'requirement_closed':
      return `appointments.cancelReason.${reason}`;
    // `bypassed` (and a missing reason) has nothing the customer needs to be told.
    default:
      return null;
  }
}

/**
 * Maps the server's showing row to a v2 status. Reads `status_v2`; falls back to the legacy
 * `status` for a row without one (a showing the backfill has not reached), folding the two
 * stages that collapsed — `dispatched` / `scheduled` → `confirmed`, `bypassed` → `cancelled`.
 * Unknown values read as `requested`, the least committal state.
 */
export function toAppointmentRawStatus(statusV2: string | null | undefined, legacy: string): AppointmentRawStatus {
  const raw = statusV2 ?? legacy;
  switch (raw) {
    case 'requested':
    case 'confirmed':
    case 'in_progress':
    case 'completed':
    case 'cancelled':
    case 'no_show':
      return raw;
    case 'dispatched':
    case 'scheduled':
      return 'confirmed';
    case 'bypassed':
      return 'cancelled';
    default:
      return 'requested';
  }
}

/** Coarse bucket for the Upcoming / Completed / Cancelled tabs. */
export function toAppointmentBucket(status: AppointmentRawStatus): AppointmentStatus {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'cancelled':
    case 'no_show':
      return 'cancelled';
    // requested / confirmed / in_progress are all still ahead.
    default:
      return 'upcoming';
  }
}
