import { CalendarCheck, CheckCircle2, Clock, Send, XCircle } from 'lucide-react-native';

import type { BadgeTone } from '@/components/ui/badge';
import type { AppointmentRawStatus } from '@/types/appointment';
import type { IconComponent } from '@/types/icon';

interface StageConfig {
  tone: BadgeTone;
  label: string;
  icon: IconComponent;
  /** Tenant-facing explanation of what this stage means. */
  description: string;
}

/**
 * Single source of truth for how a showing_request's raw server status is presented
 * to the tenant — shared by the appointment card and the detail screen so the two
 * views never drift out of sync.
 */
export const appointmentStages: Record<AppointmentRawStatus, StageConfig> = {
  requested: {
    tone: 'neutral',
    label: 'Requested',
    icon: Clock,
    description:
      "We're arranging an agent for your visit. You'll get an SMS once a viewing time is confirmed.",
  },
  dispatched: {
    tone: 'gold',
    label: 'Agent Assigned',
    icon: Send,
    description:
      'An agent is coordinating your visit. Check your SMS for a verification code — share it with the agent when they arrive at the property.',
  },
  confirmed: {
    tone: 'brand',
    label: 'Confirmed',
    icon: CalendarCheck,
    description: 'Your viewing is confirmed. The agent will meet you at the property at the scheduled time.',
  },
  completed: {
    tone: 'neutral',
    label: 'Completed',
    icon: CheckCircle2,
    description: 'This viewing has been completed.',
  },
  cancelled: {
    tone: 'neutral',
    label: 'Cancelled',
    icon: XCircle,
    description: 'This appointment was cancelled.',
  },
  bypassed: {
    tone: 'neutral',
    label: 'Cancelled',
    icon: XCircle,
    description: 'This appointment was cancelled.',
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
