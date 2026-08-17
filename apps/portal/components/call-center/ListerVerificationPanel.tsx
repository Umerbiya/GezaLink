'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import {
  logListerVerificationAttempt,
  resolveListerVerificationTask,
  type ListerVerificationRow,
} from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { PhoneOff, ShieldQuestion } from 'lucide-react';

type Mode = 'attempt' | 'resolve' | null;

function fmt(iso: string) {
  return new Date(iso).toLocaleString();
}

const TRIGGER_LABEL: Record<string, string> = {
  ghost_ladder: 'Ghosted offer',
  availability_check: 'Availability check',
};

function TaskRow({ r, onDone }: { r: ListerVerificationRow; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [pending, start] = useTransition();

  const reset = () => { setMode(null); setNote(''); setError(undefined); };
  const fail = (m: string) => setError(m);

  const doAttempt = () => {
    if (!note.trim()) return fail('A call-disposition note is required.');
    start(async () => {
      const res = await logListerVerificationAttempt(r.id, note.trim());
      if (res.error) return fail(res.error.message);
      onDone();
    });
  };

  const doResolve = (outcome: 'confirmed_available' | 'confirmed_unavailable' | 'unreachable') => {
    if (!note.trim()) return fail('A resolution note is required.');
    start(async () => {
      const res = await resolveListerVerificationTask(r.id, outcome, note.trim());
      if (res.error) return fail(res.error.message);
      onDone();
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link href={`/admin/listings/${r.listing.id}`} className="text-sm font-medium hover:underline truncate">
            {r.listing.title}
          </Link>
          <div className="flex items-center gap-2 shrink-0">
            {r.overdue ? <Badge variant="destructive">SLA overdue</Badge> : null}
            <Badge variant="secondary">{TRIGGER_LABEL[r.trigger] ?? r.trigger}</Badge>
          </div>
        </div>
        <div className="text-xs text-muted-foreground grid grid-cols-2 gap-1">
          <span>{r.listing.sub_city}, {r.listing.city}</span>
          <span>Attempts: {r.attempt_count}</span>
          <span>Opened {fmt(r.created_at)}</span>
          <span>SLA due {fmt(r.sla_due_at)}</span>
        </div>

        {mode === null ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={() => { reset(); setMode('attempt'); }}>Log call attempt</Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => { reset(); setMode('resolve'); }}>Resolve</Button>
          </div>
        ) : null}

        {mode === 'attempt' ? (
          <div className="space-y-2">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Call disposition (required) — e.g. no answer, left voicemail" className="bg-background" />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending} onClick={doAttempt}>Log attempt</Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
            </div>
          </div>
        ) : null}

        {mode === 'resolve' ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              <strong>Available</strong> keeps the listing as-is. <strong>Unavailable</strong> / <strong>Unreachable</strong> flag it for re-verification.
            </p>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Resolution note (required)" className="bg-background" />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={pending} onClick={() => doResolve('confirmed_available')}>Available</Button>
              <Button size="sm" disabled={pending} onClick={() => doResolve('confirmed_unavailable')} className="bg-amber-600 hover:bg-amber-700 text-white">Unavailable</Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => doResolve('unreachable')}>Unreachable</Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>Cancel</Button>
            </div>
          </div>
        ) : null}

        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

export function ListerVerificationPanel({ rows }: { rows: ListerVerificationRow[] }) {
  const [, start] = useTransition();
  const refresh = () => start(() => window.location.reload());

  if (rows.length === 0) {
    return (
      <Card className="bg-card border-border shadow-none">
        <CardContent className="py-10 text-center text-muted-foreground flex flex-col items-center gap-2">
          <ShieldQuestion className="h-8 w-8 opacity-50" /> No lister-verification tasks right now.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <PhoneOff className="h-4 w-4" /> {rows.length} open task{rows.length === 1 ? '' : 's'}
      </div>
      {rows.map((r) => <TaskRow key={r.id} r={r} onDone={refresh} />)}
    </div>
  );
}
