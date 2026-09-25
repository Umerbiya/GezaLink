'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import {
  completeCallback,
  rescheduleCallback,
  markCallbackUnreachable,
  logCallbackCallAttempt,
  type CallbackRow,
  type CallbackQueue,
} from '@Gezalink/api';
import type { CallDisposition } from '@Gezalink/api/call-disposition';
import { CallOutcomeBar } from '@/components/call-center/CallOutcomeBar';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  CalendarClock, PhoneCall, CheckCircle2, PhoneOff, Loader2, ChevronRight,
} from 'lucide-react';

/**
 * The Callbacks queue (Phase 4 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 4, scope item 3). Sections, not a flat table, because "when" is the
 * whole point of this queue in a way it isn't for the other five: an agent
 * needs Due-now separated from Overdue separated from merely Upcoming, not one
 * list sorted by a timestamp they have to read closely to bucket themselves.
 *
 * FOUR ROW ACTIONS, independent of each other (§5 Phase 4's own list): Call
 * logs a dial WITHOUT resolving the callback (mirrors logGhostCallAttempt /
 * logListerVerificationAttempt's own attempt-vs-resolution split); Reschedule,
 * Complete and Mark unreachable are the three ways a scheduled callback
 * actually closes (or moves). Only one row's action panel is open at a time.
 */

function fmtDue(d: Date | string): string {
  return new Date(d).toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

/** Same local→ISO conversion ScheduleCallbackPanel uses, for the reschedule input. */
function defaultRescheduleAt(current: Date | string): string {
  const d = new Date(new Date(current).getTime() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const STATUS_BADGE: Record<CallbackRow['status'], { label: string; className: string }> = {
  scheduled: { label: 'Scheduled', className: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400' },
  completed: { label: 'Completed', className: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400' },
  missed: { label: 'Unreachable', className: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400' },
  cancelled: { label: 'Cancelled', className: 'bg-muted text-muted-foreground border-transparent' },
};

type Mode = 'call' | 'reschedule' | 'complete' | 'unreachable' | null;

function CallbackCard({ row, onDone }: { row: CallbackRow; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState('');
  const [dueAt, setDueAt] = useState(() => defaultRescheduleAt(row.due_at));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const reset = () => { setMode(null); setNote(''); setError(null); };

  const doCall = async (disposition: CallDisposition, callNote: string) => {
    const res = await logCallbackCallAttempt(row.id, disposition, callNote);
    if (res.error) return { error: res.error.message };
    reset();
    return {};
  };

  const doComplete = () => start(async () => {
    const res = await completeCallback(row.id, note);
    if (res.error) { setError(res.error.message); return; }
    reset(); onDone();
  });

  const doReschedule = () => start(async () => {
    const parsed = new Date(dueAt);
    if (Number.isNaN(parsed.getTime())) { setError('Choose a valid date and time.'); return; }
    const res = await rescheduleCallback(row.id, parsed.toISOString(), note);
    if (res.error) { setError(res.error.message); return; }
    reset(); onDone();
  });

  const doUnreachable = () => {
    if (!note.trim()) { setError('Say why — a few words is enough.'); return; }
    start(async () => {
      const res = await markCallbackUnreachable(row.id, note);
      if (res.error) { setError(res.error.message); return; }
      reset(); onDone();
    });
  };

  const isOpen = row.status === 'scheduled';
  const badge = STATUS_BADGE[row.status];

  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground truncate">{row.customer}</p>
            {row.phone && <p className="text-xs text-muted-foreground font-mono">{row.phone}</p>}
          </div>
          <Badge variant="outline" className={`font-medium shrink-0 ${badge.className}`}>{badge.label}</Badge>
        </div>

        <div className="text-xs text-muted-foreground grid grid-cols-2 gap-1">
          <span title={row.reason_label}>{row.category}</span>
          <span className="text-right">{fmtDue(row.due_at)}</span>
          {row.context.href ? (
            <Link href={row.context.href} className="col-span-2 inline-flex items-center gap-1 text-primary hover:underline">
              {row.context.label} <ChevronRight className="h-3 w-3" />
            </Link>
          ) : (
            <span className="col-span-2">{row.context.label}</span>
          )}
          {row.assigned_to && <span className="col-span-2">Assigned to {row.assigned_to}</span>}
        </div>

        {row.notes && <p className="whitespace-pre-wrap text-xs text-muted-foreground border-l-2 border-border pl-2">{row.notes}</p>}

        {isOpen && (
          <>
            {mode === null && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setMode('call')}><PhoneCall className="h-3.5 w-3.5" /> Call</Button>
                <Button size="sm" variant="outline" onClick={() => setMode('reschedule')}><CalendarClock className="h-3.5 w-3.5" /> Reschedule</Button>
                <Button size="sm" variant="outline" onClick={() => setMode('complete')}><CheckCircle2 className="h-3.5 w-3.5" /> Complete</Button>
                <Button size="sm" variant="outline" onClick={() => setMode('unreachable')}><PhoneOff className="h-3.5 w-3.5" /> Mark unreachable</Button>
              </div>
            )}

            {mode === 'call' && (
              <div className="max-w-md">
                <CallOutcomeBar phone={row.phone} name={row.customer} label="Customer" onLog={doCall} disabled={pending} />
                <Button size="sm" variant="ghost" className="mt-1" onClick={reset}>Close</Button>
              </div>
            )}

            {mode === 'reschedule' && (
              <div className="space-y-2 max-w-sm">
                <Input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="bg-background" />
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why (optional)" className="bg-background" rows={2} />
                <div className="flex gap-2">
                  <Button size="sm" disabled={pending || !dueAt} onClick={doReschedule}>
                    {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Reschedule
                  </Button>
                  <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
                </div>
              </div>
            )}

            {mode === 'complete' && (
              <div className="space-y-2 max-w-sm">
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="How did it go? (optional)" className="bg-background" rows={2} />
                <div className="flex gap-2">
                  <Button size="sm" disabled={pending} onClick={doComplete}>
                    {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Complete
                  </Button>
                  <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
                </div>
              </div>
            )}

            {mode === 'unreachable' && (
              <div className="space-y-2 max-w-sm">
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened — required" className="bg-background" rows={2} />
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={pending || !note.trim()} onClick={doUnreachable}>
                    {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Confirm unreachable
                  </Button>
                  <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
                </div>
              </div>
            )}

            {error && <p className="text-xs text-destructive">{error}</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Section({ title, rows, onDone, emptyHint }: { title: string; rows: CallbackRow[]; onDone: () => void; emptyHint?: string }) {
  if (rows.length === 0 && !emptyHint) return null;
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
        {title} <span className="text-xs font-normal text-muted-foreground">({rows.length})</span>
      </h2>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyHint}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((r) => <CallbackCard key={r.id} row={r} onDone={onDone} />)}
        </div>
      )}
    </div>
  );
}

export function CallbackQueuePanel({ queue }: { queue: CallbackQueue }) {
  const [, startTransition] = useTransition();
  const refresh = () => startTransition(() => window.location.reload());

  const totalOpen = queue.due_now.length + queue.overdue.length + queue.today.length + queue.upcoming.length;

  if (totalOpen === 0 && queue.completed.length === 0) {
    return (
      <Card className="bg-card border-border shadow-none">
        <CardContent className="py-10 text-center text-muted-foreground flex flex-col items-center gap-2">
          <CalendarClock className="h-8 w-8 opacity-50" /> No callbacks yet — schedule one from an intake screen.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Section title="Overdue" rows={queue.overdue} onDone={refresh} />
      <Section title="Due now" rows={queue.due_now} onDone={refresh} emptyHint={totalOpen === 0 ? undefined : 'Nothing due in the next 30 minutes.'} />
      <Section title="Today" rows={queue.today} onDone={refresh} />
      <Section title="Upcoming" rows={queue.upcoming} onDone={refresh} />
      <Section title="Completed" rows={queue.completed} onDone={refresh} />
    </div>
  );
}
