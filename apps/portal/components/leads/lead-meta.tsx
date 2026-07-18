import {
  Sparkles, Unlock, PhoneCall, ClipboardCheck, CalendarCheck, CalendarClock,
  Handshake, Send, ArrowLeftRight, BadgeCheck, CheckCircle2, Archive,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Lead-specific presentational pieces, following the same pattern as
// components/listings/listing-meta.tsx — one source of truth for how a lead's
// status is labelled and coloured across the list and detail views.

export const LEAD_STATUS_LABELS: Record<string, string> = {
  new: 'New',
  unlocked: 'Unlocked',
  contacted: 'Contacted',
  qualified: 'Qualified',
  availability_confirmed: 'Availability Confirmed',
  showing_scheduled: 'Showing Scheduled',
  negotiating: 'Negotiating',
  offer_submitted: 'Offer Submitted',
  counter_offer: 'Counter Offer',
  agreement_reached: 'Agreement Reached',
  converted: 'Converted',
  archived: 'Archived',
};

const LEAD_STATUS_META: Record<string, string> = {
  new: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400',
  unlocked: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  contacted: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  qualified: 'bg-sky-500/10 text-sky-600 border-sky-500/20 dark:text-sky-400',
  availability_confirmed: 'bg-sky-500/10 text-sky-600 border-sky-500/20 dark:text-sky-400',
  showing_scheduled: 'bg-violet-500/10 text-violet-600 border-violet-500/20 dark:text-violet-400',
  negotiating: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  offer_submitted: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  counter_offer: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  agreement_reached: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  converted: 'bg-cyan-500/10 text-cyan-600 border-cyan-500/20 dark:text-cyan-400',
  archived: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20',
};

const LEAD_STATUS_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  new: Sparkles,
  unlocked: Unlock,
  contacted: PhoneCall,
  qualified: ClipboardCheck,
  availability_confirmed: CalendarCheck,
  showing_scheduled: CalendarClock,
  negotiating: Handshake,
  offer_submitted: Send,
  counter_offer: ArrowLeftRight,
  agreement_reached: BadgeCheck,
  converted: CheckCircle2,
  archived: Archive,
};

export function LeadStatusBadge({
  status,
  withIcon = false,
  className,
}: {
  status: string;
  withIcon?: boolean;
  className?: string;
}) {
  const Icon = LEAD_STATUS_ICON[status];
  return (
    <Badge variant="outline" className={cn('font-medium', LEAD_STATUS_META[status] ?? LEAD_STATUS_META.new, className)}>
      {withIcon && Icon && <Icon className="h-3 w-3" />}
      {LEAD_STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

// The ordered pipeline a lead advances through, used to render a progress
// stepper on the detail view. `archived` is a terminal off-ramp, not a stage.
export const LEAD_PIPELINE: { key: string; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'unlocked', label: 'Unlocked' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'qualified', label: 'Qualified' },
  { key: 'showing_scheduled', label: 'Showing' },
  { key: 'negotiating', label: 'Negotiating' },
  { key: 'agreement_reached', label: 'Agreement' },
  { key: 'converted', label: 'Converted' },
];

// Maps every status onto its nearest pipeline stage index so intermediate
// states (offer_submitted, counter_offer, availability_confirmed…) still light
// up the right amount of the stepper.
const PIPELINE_INDEX: Record<string, number> = {
  new: 0,
  unlocked: 1,
  contacted: 2,
  qualified: 3,
  availability_confirmed: 3,
  showing_scheduled: 4,
  negotiating: 5,
  offer_submitted: 5,
  counter_offer: 5,
  agreement_reached: 6,
  converted: 7,
  archived: -1,
};

export function pipelineIndex(status: string): number {
  return PIPELINE_INDEX[status] ?? 0;
}

// ── SLA helpers ────────────────────────────────────────────────────────────

export interface SlaState {
  breached: boolean;
  critical: boolean;
  label: string;
  /** Tailwind text colour token for the timer value. */
  tone: string;
  /** Tailwind text colour token for the accompanying icon. */
  iconTone: string;
}

export function slaState(lead: { sla_due_at?: string | Date | null; sla_breached?: boolean }, now = Date.now()): SlaState {
  if (!lead.sla_due_at) {
    return { breached: false, critical: false, label: 'No SLA', tone: 'text-muted-foreground', iconTone: 'text-muted-foreground' };
  }
  const diff = new Date(lead.sla_due_at).getTime() - now;
  const breached = Boolean(lead.sla_breached) || diff < 0;
  const critical = !breached && diff < 30 * 60 * 1000; // < 30 min
  if (breached) {
    return { breached: true, critical: false, label: 'Breached', tone: 'text-red-600 dark:text-red-400', iconTone: 'text-red-500' };
  }
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  const label = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  return {
    breached: false,
    critical,
    label,
    tone: critical ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400',
    iconTone: critical ? 'text-amber-500' : 'text-emerald-500',
  };
}
