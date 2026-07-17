import { Clock, Send, CheckCircle2, Video, Ban, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Single source of truth for showing-status colors/labels/icons — shared by the
// list (stat tiles, calendar dots, row badges) and the detail screen so every
// surface renders the same status the same way.

export const SHOWING_STATUS_LABELS: Record<string, string> = {
  requested: 'Requested',
  dispatched: 'Dispatched',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  bypassed: 'Bypassed',
};

const SHOWING_STATUS_META: Record<string, { className: string; dot: string; icon: React.ComponentType<{ className?: string }> }> = {
  requested: { className: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400', dot: 'bg-indigo-500', icon: Clock },
  dispatched: { className: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400', dot: 'bg-amber-500', icon: Send },
  confirmed: { className: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400', dot: 'bg-emerald-500', icon: CheckCircle2 },
  completed: { className: 'bg-sky-500/10 text-sky-600 border-sky-500/20 dark:text-sky-400', dot: 'bg-sky-500', icon: Video },
  cancelled: { className: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20', dot: 'bg-zinc-400', icon: Ban },
  bypassed: { className: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400', dot: 'bg-red-500', icon: ShieldAlert },
};

export function showingStatusMeta(status: string) {
  return SHOWING_STATUS_META[status] ?? SHOWING_STATUS_META.cancelled;
}

export function ShowingStatusBadge({ status, className }: { status: string; className?: string }) {
  const meta = showingStatusMeta(status);
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={cn('font-medium capitalize', meta.className, className)}>
      <Icon className="h-3 w-3" />
      {SHOWING_STATUS_LABELS[status] ?? status}
    </Badge>
  );
}
