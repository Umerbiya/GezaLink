'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  completeFollowUp, logActivity, markFollowUpMissed, rescheduleFollowUp,
} from '@Gezalink/api/actions/advisor';
import type { AppError } from '@Gezalink/api';
import type { FollowUpRow } from '@Gezalink/api/domain/follow-ups';
import type { CallDisposition } from '@Gezalink/api/call-disposition';
import { CallOutcomeBar } from '@/components/activity/CallOutcomeBar';
import { describeError } from '@/components/intake/intake-meta';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { CalendarClock, PhoneCall, CheckCircle2, PhoneOff, Loader2, ChevronRight } from 'lucide-react';

/**
 * The follow-up worklist (stage-3.md route table, `/admin/follow-ups`): the
 * promises the signed-in person made, in four buckets — overdue, due now, today,
 * upcoming — because "when" is the whole point of this queue. A person needs
 * Overdue separated from merely Upcoming, not one list sorted by a timestamp they
 * have to read closely.
 *
 * Everything here goes through the Stage 2 follow-up actions, whose authorization is the matrix
 * (assignee, or the owner of the brief) and which cannot be pointed at a closed
 * follow-up (`follow_up_closed`).
 *
 * Four row actions, independent of each other: **Call** logs a dial as an
 * `Activity` *without* resolving the follow-up (a dial that did not connect has
 * not discharged the promise); **Reschedule**, **Complete** and **Couldn't reach
 * them** are the three ways a scheduled follow-up actually closes or moves. Only
 * one row's action panel is open at a time.
 */

export interface FollowUpQueueData {
  overdue: FollowUpRow[];
  dueNow: FollowUpRow[];
  today: FollowUpRow[];
  upcoming: FollowUpRow[];
}

function fmtDue(d: Date | string): string {
  return new Date(d).toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

/** An hour after the current due time, as a `datetime-local` value. */
function defaultRescheduleAt(current: Date | string): string {
  const d = new Date(new Date(current).getTime() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const BUCKET_BADGE: Record<string, { label: string; className: string }> = {
  overdue: { label: 'Overdue', className: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400' },
  due_now: { label: 'Due now', className: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400' },
  today: { label: 'Today', className: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400' },
  upcoming: { label: 'Upcoming', className: 'bg-muted text-muted-foreground border-transparent' },
};

type Mode = 'call' | 'reschedule' | 'complete' | 'unreachable' | null;

export function FollowUpCard({ row, onDone }: { row: FollowUpRow; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState('');
  const [dueAt, setDueAt] = useState(() => defaultRescheduleAt(row.dueAt));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const reset = () => { setMode(null); setNote(''); setError(null); };

  const doCall = async (disposition: CallDisposition, callNote: string) => {
    const res = await logActivity({
      type: 'call',
      direction: 'outbound',
      disposition,
      body: callNote || null,
      customerId: row.customerId,
      requirementId: row.requirementId,
      inquiryId: row.inquiryId,
    });
    if (res.error) return { error: describeError(res.error) };
    reset();
    return {};
  };

  const settle = (action: () => Promise<{ error: AppError | null }>) =>
    start(async () => {
      const res = await action();
      if (res.error) { setError(describeError(res.error)); return; }
      reset();
      onDone();
    });

  const doComplete = () => settle(() => completeFollowUp(row.id, note.trim() || null));

  const doReschedule = () => {
    const parsed = new Date(dueAt);
    if (Number.isNaN(parsed.getTime())) { setError('Choose a valid date and time.'); return; }
    settle(() => rescheduleFollowUp(row.id, parsed.toISOString(), note.trim() || null));
  };

  const doUnreachable = () => {
    if (!note.trim()) { setError('Say why — a few words is enough.'); return; }
    settle(() => markFollowUpMissed(row.id, note.trim()));
  };

  const badge = row.bucket ? BUCKET_BADGE[row.bucket] : null;

  return (
    <Card className="border-border bg-card shadow-none">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">{row.context.label}</p>
            <p className="text-xs text-muted-foreground">{row.reasonLabel}</p>
          </div>
          {badge && <Badge variant="outline" className={`shrink-0 font-medium ${badge.className}`}>{badge.label}</Badge>}
        </div>

        <div className="grid grid-cols-2 gap-1 text-xs text-muted-foreground">
          <span>{row.category}</span>
          <span className="text-right">{fmtDue(row.dueAt)}</span>
          <Link href={row.context.href} className="col-span-2 inline-flex items-center gap-1 text-primary hover:underline">
            {row.context.kind === 'requirement' ? 'Open requirement' : 'Open inquiry'} <ChevronRight className="h-3 w-3" />
          </Link>
          {row.assignedTo?.full_name && <span className="col-span-2">Assigned to {row.assignedTo.full_name}</span>}
        </div>

        {row.notes && <p className="whitespace-pre-wrap border-l-2 border-border pl-2 text-xs text-muted-foreground">{row.notes}</p>}

        {mode === null && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setMode('call')}><PhoneCall className="h-3.5 w-3.5" /> Log a call</Button>
            <Button size="sm" variant="outline" onClick={() => setMode('reschedule')}><CalendarClock className="h-3.5 w-3.5" /> Reschedule</Button>
            <Button size="sm" variant="outline" onClick={() => setMode('complete')}><CheckCircle2 className="h-3.5 w-3.5" /> Complete</Button>
            <Button size="sm" variant="outline" onClick={() => setMode('unreachable')}><PhoneOff className="h-3.5 w-3.5" /> Couldn&apos;t reach them</Button>
          </div>
        )}

        {mode === 'call' && (
          <div className="max-w-md">
            <CallOutcomeBar phone={null} name={row.context.label} label="Customer" onLog={doCall} disabled={pending} />
            <Button size="sm" variant="ghost" className="mt-1" onClick={reset}>Close</Button>
          </div>
        )}

        {mode === 'reschedule' && (
          <div className="max-w-sm space-y-2">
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
          <div className="max-w-sm space-y-2">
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
          <div className="max-w-sm space-y-2">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened — required" className="bg-background" rows={2} />
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={pending || !note.trim()} onClick={doUnreachable}>
                {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Confirm
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
            </div>
          </div>
        )}

        {error && <p className="text-xs text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}

function Section({ title, rows, onDone, emptyHint }: { title: string; rows: FollowUpRow[]; onDone: () => void; emptyHint?: string }) {
  if (rows.length === 0 && !emptyHint) return null;
  return (
    <div className="space-y-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {title} <span className="text-xs font-normal text-muted-foreground">({rows.length})</span>
      </h2>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyHint}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((r) => <FollowUpCard key={r.id} row={r} onDone={onDone} />)}
        </div>
      )}
    </div>
  );
}

export function FollowUpQueuePanel({ queue }: { queue: FollowUpQueueData }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  // The server re-reads all four buckets, so a completed or moved row lands in
  // the right section without any client-side bookkeeping.
  const refresh = () => startTransition(() => router.refresh());

  const totalOpen = queue.overdue.length + queue.dueNow.length + queue.today.length + queue.upcoming.length;

  if (totalOpen === 0) {
    return (
      <Card className="border-border bg-card shadow-none">
        <CardContent className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
          <CalendarClock className="h-8 w-8 opacity-50" /> No follow-ups yet — schedule one from a requirement or an inquiry.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Section title="Overdue" rows={queue.overdue} onDone={refresh} />
      <Section title="Due now" rows={queue.dueNow} onDone={refresh} emptyHint="Nothing due in the next 30 minutes." />
      <Section title="Today" rows={queue.today} onDone={refresh} />
      <Section title="Upcoming" rows={queue.upcoming} onDone={refresh} />
    </div>
  );
}
