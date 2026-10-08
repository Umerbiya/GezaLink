'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { scheduleFollowUp } from '@Gezalink/api/actions/advisor';
import type { FollowUpRow } from '@Gezalink/api/domain/follow-ups';
import { FOLLOW_UP_REASONS, FOLLOW_UP_REASON_LABELS } from '@/components/follow-ups/follow-up-meta';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FollowUpCard } from '@/components/follow-ups/FollowUpQueuePanel';
import { describeError } from '@/components/intake/intake-meta';
import { CalendarClock, Loader2 } from 'lucide-react';

function defaultDueAt(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Schedule a follow-up on this requirement. This writes a `FollowUp`, whose assignee the
 * domain derives (the owning advisor, or the agent while it is still intake's).
 */
export function ScheduleFollowUpForm({ requirementId }: { requirementId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string>('customer_requested');
  const [dueAt, setDueAt] = useState(defaultDueAt);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    // `datetime-local` is the browser's local time; converting here keeps the
    // server's own timezone out of it.
    const parsed = new Date(dueAt);
    if (Number.isNaN(parsed.getTime())) { setError('Choose a valid date and time.'); return; }
    start(async () => {
      const res = await scheduleFollowUp({ requirementId, reason, note: note.trim() || null, dueAt: parsed.toISOString() });
      if (res.error) { setError(describeError(res.error)); return; }
      setOpen(false);
      setNote('');
      router.refresh();
    });
  };

  if (!open) {
    return <Button size="sm" variant="outline" onClick={() => { setDueAt(defaultDueAt()); setOpen(true); }}><CalendarClock className="h-3.5 w-3.5" /> Schedule a follow-up</Button>;
  }

  return (
    <div className="max-w-md space-y-3">
      <select value={reason} onChange={(e) => setReason(e.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
        {FOLLOW_UP_REASONS.map((r) => <option key={r} value={r}>{FOLLOW_UP_REASON_LABELS[r]}</option>)}
      </select>
      <Input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="bg-card border-border" />
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="bg-card border-border"
        placeholder={reason === 'other' ? 'Say why (required)' : 'Anything the next person should know (optional)'} />
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" onClick={submit} disabled={pending || !dueAt || (reason === 'other' && !note.trim())}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Schedule
        </Button>
        <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setError(null); }} disabled={pending}>Cancel</Button>
      </div>
    </div>
  );
}

/**
 * Follow-ups tab: the promises on this requirement, whoever holds them. Open ones
 * reuse the queue's card (log a call, reschedule, complete, couldn't reach), so a
 * promise is worked the same way here as from `/admin/follow-ups`.
 */
export function FollowUpsTab({ requirementId, rows, canSchedule }: { requirementId: string; rows: FollowUpRow[]; canSchedule: boolean }) {
  const router = useRouter();
  const open = rows.filter((r) => r.status === 'scheduled');
  const closed = rows.filter((r) => r.status !== 'scheduled');

  return (
    <div className="space-y-5">
      {canSchedule && (
        <Card className="shadow-none"><CardContent className="p-4"><ScheduleFollowUpForm requirementId={requirementId} /></CardContent></Card>
      )}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Open <span className="text-xs font-normal text-muted-foreground">({open.length})</span></h2>
        {open.length === 0 ? <p className="text-sm text-muted-foreground">Nothing promised on this requirement.</p> : (
          <div className="grid gap-3 sm:grid-cols-2">
            {open.map((r) => <FollowUpCard key={r.id} row={r} onDone={() => router.refresh()} />)}
          </div>
        )}
      </div>
      {closed.length > 0 && (
        <Card className="shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-sm">Closed</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y divide-border text-sm">
              {closed.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{r.reasonLabel}{r.notes ? <span className="ml-2 text-muted-foreground">{r.notes.split('\n').pop()}</span> : null}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {new Date(r.completedAt ?? r.dueAt).toLocaleDateString()}
                    <Badge variant="outline" className="capitalize">{r.status.replace(/_/g, ' ')}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
