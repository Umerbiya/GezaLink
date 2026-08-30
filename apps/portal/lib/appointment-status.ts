import {
  CalendarCheck,
  CalendarClock,
  CalendarX,
  CheckCircle2,
  Clock,
  Navigation,
  Send,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { TenantShowing } from '@Gezalink/api/public/showings';

/**
 * Web mirror of mobile `lib/appointment-status.ts` — the single source of truth
 * for presenting a showing_request's raw server status to the tenant, shared by
 * the appointments list card and the detail page so the two never drift.
 *
 * This module carries **no copy**: each stage exposes a `key` into the
 * `appointments.stage.*` next-intl namespace, so labels/descriptions translate
 * with the rest of the UI. Tones map to the same web token set as the offer pills.
 */

export type AppointmentRawStatus =
  | 'requested'
  | 'dispatched'
  | 'scheduled'
  | 'confirmed'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'bypassed';

/** Coarse bucket backing the Upcoming / Completed / Cancelled tabs. */
export type AppointmentStatus = 'upcoming' | 'completed' | 'cancelled';

const NEUTRAL = 'bg-muted text-muted-foreground';
const GOLD = 'bg-gold-bg text-gold';
const BRAND = 'bg-brand text-primary-foreground';
const DANGER = 'bg-[var(--danger)]/10 text-[var(--danger)]';

/**
 * A raw status, plus the derived `expired` state — the key set of
 * `appointments.stage.*` in the message catalogs.
 */
export type AppointmentStageKey = AppointmentRawStatus | 'expired';

export interface StageConfig {
  className: string;
  /** Key within the `appointments` namespace: `stage.<key>.label` / `.description`. */
  key: AppointmentStageKey;
  icon: LucideIcon;
}

export const appointmentStages: Record<AppointmentRawStatus, StageConfig> = {
  requested: { className: NEUTRAL, key: 'requested', icon: Clock },
  dispatched: { className: GOLD, key: 'dispatched', icon: Send },
  scheduled: { className: GOLD, key: 'scheduled', icon: CalendarClock },
  confirmed: { className: BRAND, key: 'confirmed', icon: CalendarCheck },
  in_progress: { className: BRAND, key: 'in_progress', icon: Navigation },
  completed: { className: NEUTRAL, key: 'completed', icon: CheckCircle2 },
  cancelled: { className: NEUTRAL, key: 'cancelled', icon: XCircle },
  bypassed: { className: NEUTRAL, key: 'bypassed', icon: XCircle },
};

/**
 * "Expired" is a derived, client-only state (not a server ShowingStatus): a
 * still-pending viewing whose scheduled day is already in the past.
 */
const expiredStage: StageConfig = { className: DANGER, key: 'expired', icon: CalendarX };

export function toRawStatus(status: string): AppointmentRawStatus {
  return (appointmentStages[status as AppointmentRawStatus] ? status : 'requested') as AppointmentRawStatus;
}

/** Coarse bucket for the tabs — completed / cancelled are terminal, everything else is upcoming. */
export function coarseStatus(raw: AppointmentRawStatus): AppointmentStatus {
  switch (raw) {
    case 'completed':
      return 'completed';
    case 'cancelled':
    case 'bypassed':
      return 'cancelled';
    default:
      return 'upcoming';
  }
}

/** True when `iso` falls on a calendar day strictly before today (local time, date-only). */
export function isBeforeToday(iso: string | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return day.getTime() < startOfToday.getTime();
}

/**
 * True when a showing is still pending (coarse 'upcoming') but its scheduled day
 * has already passed. Completed / cancelled showings are terminal and never expire.
 */
export function isShowingExpired(s: TenantShowing): boolean {
  return coarseStatus(toRawStatus(s.status)) === 'upcoming' && isBeforeToday(s.scheduled_at);
}

/** The stage config to render for a showing, accounting for the derived expired state. */
export function showingDisplayStage(s: TenantShowing): StageConfig {
  return isShowingExpired(s) ? expiredStage : appointmentStages[toRawStatus(s.status)];
}

/**
 * Tenant-facing milestones for the progress stepper. `in_progress` folds into the
 * `confirmed` milestone (the precise "In progress" label still shows in the hero).
 */
export const appointmentStageOrder: readonly AppointmentRawStatus[] = [
  'requested',
  'dispatched',
  'scheduled',
  'confirmed',
  'completed',
];

/** Resolves any raw status to its stepper index; -1 for stages off the stepper (cancelled/bypassed). */
export function appointmentStageIndex(status: AppointmentRawStatus): number {
  if (status === 'in_progress') return appointmentStageOrder.indexOf('confirmed');
  return appointmentStageOrder.indexOf(status);
}

export function isCancelledStage(status: AppointmentRawStatus): boolean {
  return status === 'cancelled' || status === 'bypassed';
}

/** The buckets the appointments list can be filtered by (adds derived `expired` + `all`). */
export type AppointmentFilter = 'all' | 'upcoming' | 'expired' | 'completed' | 'cancelled';

/** True when a showing belongs in the given list filter/tab. */
export function matchesAppointmentFilter(s: TenantShowing, filter: AppointmentFilter): boolean {
  const coarse = coarseStatus(toRawStatus(s.status));
  switch (filter) {
    case 'all':
      return true;
    case 'expired':
      return isShowingExpired(s);
    case 'upcoming':
      return coarse === 'upcoming' && !isShowingExpired(s);
    case 'completed':
      return coarse === 'completed';
    case 'cancelled':
      return coarse === 'cancelled';
  }
}
