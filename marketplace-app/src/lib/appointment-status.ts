import { CalendarCheck, CheckCircle2, Clock, Send, XCircle } from 'lucide-react-native';

import type { BadgeTone } from '@/components/ui/badge';
import type { MessageKey } from '@/i18n/messages';
import type { AppointmentRawStatus } from '@/types/appointment';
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
  dispatched: {
    tone: 'gold',
    labelKey: 'appointments.stage.dispatched.label',
    icon: Send,
    descriptionKey: 'appointments.stage.dispatched.description',
  },
  confirmed: {
    tone: 'brand',
    labelKey: 'appointments.stage.confirmed.label',
    icon: CalendarCheck,
    descriptionKey: 'appointments.stage.confirmed.description',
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
  bypassed: {
    tone: 'neutral',
    labelKey: 'appointments.stage.cancelled.label',
    icon: XCircle,
    descriptionKey: 'appointments.stage.cancelled.description',
  },
};

/** Ordered stages for the progress stepper — cancelled/bypassed appointments don't use it. */
export const appointmentStageOrder: readonly AppointmentRawStatus[] = [
  'requested',
  'dispatched',
  'confirmed',
  'completed',
];

export function isCancelledStage(status: AppointmentRawStatus): boolean {
  return status === 'cancelled' || status === 'bypassed';
}
