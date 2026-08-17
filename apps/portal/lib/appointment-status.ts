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
 * the appointments list card and the detail page so the two never drift. Copy is
 * inline English (public web is English pending the G4/W58 i18n sweep); tones map
 * to the same web token set used by the offers pills.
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

export interface StageConfig {
  className: string;
  label: string;
  icon: LucideIcon;
  /** Tenant-facing explanation of what this stage means. */
  description: string;
}

export const appointmentStages: Record<AppointmentRawStatus, StageConfig> = {
  requested: {
    className: NEUTRAL,
    label: 'Requested',
    icon: Clock,
    description: 'We’ve received your viewing request and are assigning a GezaLink rep.',
  },
  dispatched: {
    className: GOLD,
    label: 'Dispatched',
    icon: Send,
    description: 'A GezaLink rep has been assigned and is arranging your viewing.',
  },
  scheduled: {
    className: GOLD,
    label: 'Scheduled',
    icon: CalendarClock,
    description: 'A viewing slot has been set. We’ll confirm the final details shortly.',
  },
  confirmed: {
    className: BRAND,
    label: 'Confirmed',
    icon: CalendarCheck,
    description: 'Your viewing is confirmed. Please arrive on time and bring a valid ID.',
  },
  in_progress: {
    className: BRAND,
    label: 'In progress',
    icon: Navigation,
    description: 'The rep has started the viewing and is on-site.',
  },
  completed: {
    className: NEUTRAL,
    label: 'Completed',
    icon: CheckCircle2,
    description: 'This viewing is complete. We hope it was helpful.',
  },
  cancelled: {
    className: NEUTRAL,
    label: 'Cancelled',
    icon: XCircle,
    description: 'This viewing was cancelled.',
  },
  bypassed: {
    className: NEUTRAL,
    label: 'Cancelled',
    icon: XCircle,
    description: 'This viewing was cancelled.',
  },
};

/**
 * "Expired" is a derived, client-only state (not a server ShowingStatus): a
 * still-pending viewing whose scheduled day is already in the past.
 */
const expiredStage: StageConfig = {
  className: DANGER,
  label: 'Expired',
  icon: CalendarX,
  description: 'This viewing date has passed. Reschedule through the call center below.',
};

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

/** Empty-state copy per tab (title + hint). */
export const emptyCopy: Record<AppointmentFilter, { title: string; hint: string }> = {
  all: { title: 'No viewings yet', hint: 'Book a viewing from any listing to see it here.' },
  upcoming: { title: 'No upcoming viewings', hint: 'Your scheduled viewings will appear here.' },
  expired: { title: 'No expired viewings', hint: 'Viewings whose date has passed show up here.' },
  completed: { title: 'No completed viewings', hint: 'Viewings you’ve attended will appear here.' },
  cancelled: { title: 'No cancelled viewings', hint: 'Viewings you’ve cancelled will appear here.' },
};
