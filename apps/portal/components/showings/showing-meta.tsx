import { Ban, CheckCircle2, Clock, PlayCircle, UserX, Video } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Single source of truth for showing-status colours / labels / icons — shared by
// the oversight list, the detail page and the field screen, so every surface
// renders the same status the same way. The six values are the unified
// `ShowingStatus` (Stage 1): `dispatched` / `scheduled` collapsed into
// `confirmed`, and `bypassed` is `cancelled` with a reason.

export const SHOWING_STATUS_LABELS: Record<string, string> = {
  requested: 'Requested',
  confirmed: 'Confirmed',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

const SHOWING_STATUS_META: Record<string, { className: string; dot: string; icon: React.ComponentType<{ className?: string }> }> = {
  requested: { className: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400', dot: 'bg-indigo-500', icon: Clock },
  confirmed: { className: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400', dot: 'bg-emerald-500', icon: CheckCircle2 },
  in_progress: { className: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400', dot: 'bg-amber-500', icon: PlayCircle },
  completed: { className: 'bg-sky-500/10 text-sky-600 border-sky-500/20 dark:text-sky-400', dot: 'bg-sky-500', icon: Video },
  cancelled: { className: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20', dot: 'bg-zinc-400', icon: Ban },
  no_show: { className: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400', dot: 'bg-red-500', icon: UserX },
};

export function showingStatusMeta(status: string) {
  return SHOWING_STATUS_META[status] ?? SHOWING_STATUS_META.cancelled;
}

export function ShowingStatusBadge({ status, className }: { status: string; className?: string }) {
  const meta = showingStatusMeta(status);
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={cn('font-medium', meta.className, className)}>
      <Icon className="h-3 w-3" />
      {SHOWING_STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

export const SHOWING_OUTCOME_LABELS: Record<string, string> = {
  interested: 'Interested',
  not_interested: 'Not interested',
  needs_follow_up: 'Needs follow-up',
  owner_cancelled: 'Owner cancelled',
  tenant_did_not_attend: 'No-show',
};

export const SHOWING_CANCEL_REASON_LABELS: Record<string, string> = {
  customer_cancelled: 'The customer cancelled',
  owner_cancelled: 'The owner / lister cancelled',
  executor_unavailable: 'The executor could no longer attend',
  listing_unavailable: 'The listing is no longer available',
  requirement_closed: 'The requirement closed',
  bypassed: 'Bypass suspected',
};

/** The list's status tabs, in the order a person works through them. */
export const SHOWING_STATUS_FILTERS = ['confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'] as const;

export function parseShowingStatus(raw: string | string[] | undefined): (typeof SHOWING_STATUS_FILTERS)[number] | undefined {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (SHOWING_STATUS_FILTERS as readonly string[]).includes(v ?? '')
    ? (v as (typeof SHOWING_STATUS_FILTERS)[number])
    : undefined;
}

/** "Tue, Oct 6, 14:00" in the slot's own clock (slots are stored as UTC wall-clock). */
export function formatShowingWhen(iso: string | null): string {
  if (!iso) return 'Not scheduled';
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
  });
}
