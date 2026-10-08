import {
  CalendarCheck,
  CalendarX,
  CheckCircle2,
  Clock,
  Navigation,
  UserX,
  XCircle,
} from 'lucide-react-native';

import type { BadgeTone } from '@/components/ui/badge';
import type { MessageKey } from '@/i18n/messages';
import { isBeforeToday } from '@/lib/date';
import type { Appointment, AppointmentRawStatus } from '@/types/appointment';
import type { IconComponent } from '@/types/icon';

interface StageConfig {
  tone: BadgeTone;
  labelKey: MessageKey;
  icon: IconComponent;
  /** Tenant-facing explanation of what this stage means. */
  descriptionKey: MessageKey;
}

/**
 * Single source of truth for how a showing_request's raw server status is presented
 * to the tenant — shared by the appointment card and the detail screen so the two
 * views never drift out of sync. Labels/descriptions are message keys, resolved via
 * `t()` at the call site (this module is plain data, not a component).
 */
export const appointmentStages: Record<AppointmentRawStatus, StageConfig> = {
  requested: {
    tone: 'neutral',
    labelKey: 'appointments.stage.requested.label',
    icon: Clock,
    descriptionKey: 'appointments.stage.requested.description',
  },
  confirmed: {
    tone: 'brand',
    labelKey: 'appointments.stage.confirmed.label',
    icon: CalendarCheck,
    descriptionKey: 'appointments.stage.confirmed.description',
  },
  in_progress: {
    tone: 'brand',
    labelKey: 'appointments.stage.in_progress.label',
    icon: Navigation,
    descriptionKey: 'appointments.stage.in_progress.description',
  },
  completed: {
    tone: 'neutral',
    labelKey: 'appointments.stage.completed.label',
    icon: CheckCircle2,
    descriptionKey: 'appointments.stage.completed.description',
  },
  cancelled: {
    tone: 'neutral',
    labelKey: 'appointments.stage.cancelled.label',
    icon: XCircle,
    descriptionKey: 'appointments.stage.cancelled.description',
  },
  no_show: {
    tone: 'neutral',
    labelKey: 'appointments.stage.no_show.label',
    icon: UserX,
    descriptionKey: 'appointments.stage.no_show.description',
  },
};

/**
 * "Expired" is a derived, client-only state (not a server ShowingStatus): a still-pending
 * viewing whose scheduled day is already in the past. It's presented like a stage so the
 * card and detail hero can render it uniformly.
 */
const expiredStage: StageConfig = {
  tone: 'danger',
  labelKey: 'appointments.stage.expired.label',
  icon: CalendarX,
  descriptionKey: 'appointments.stage.expired.description',
};

/**
 * True when an appointment is still pending (coarse status 'upcoming') but its scheduled
 * day has already passed. Completed / cancelled appointments are terminal and never expire.
 * Date-only (see `isBeforeToday`) so a same-day late arrival is still valid.
 */
export function isAppointmentExpired(a: Appointment): boolean {
  return a.status === 'upcoming' && isBeforeToday(a.scheduledAt);
}

/** The stage config to render for an appointment, accounting for the derived expired state. */
export function appointmentDisplayStage(a: Appointment): StageConfig {
  return isAppointmentExpired(a) ? expiredStage : appointmentStages[a.rawStatus];
}

/**
 * The buckets the appointments list can be filtered by. Unlike the coarse
 * {@link AppointmentStatus}, this includes the derived `expired` state and an
 * `all` catch-all — so `upcoming` here means "still ahead", explicitly *excluding*
 * expired viewings (which get their own tab).
 */
export type AppointmentFilter = 'all' | 'upcoming' | 'expired' | 'completed' | 'cancelled';

/** True when an appointment belongs in the given list filter/tab. */
export function matchesAppointmentFilter(a: Appointment, filter: AppointmentFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'expired':
      return isAppointmentExpired(a);
    case 'upcoming':
      return a.status === 'upcoming' && !isAppointmentExpired(a);
    case 'completed':
      return a.status === 'completed';
    case 'cancelled':
      return a.status === 'cancelled';
  }
}
