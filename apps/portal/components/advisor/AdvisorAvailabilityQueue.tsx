'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import {
  logListerVerificationAttempt,
  resolveListerVerificationTask,
  type AvailabilityQueueRow,
} from '@Gezalink/api';
import type { CallDisposition } from '@Gezalink/api/call-disposition';
import { CallOutcomeBar } from '@/components/call-center/CallOutcomeBar';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ShieldQuestion, ArrowRight } from 'lucide-react';

/**
 * The advisor availability queue (Phase 3 — docs/advisor/sep_25_implementationplan.md
 * §2.5, §4 Phase 3). Two card shapes for the two sources the queue unions:
 * a "pending verification" case with no open chase yet just links to the case
 * workspace, where confirming/marking unavailable already lives
 * (AvailabilityStep, Phase 2); a case WITH an open lister-verification task
 * gets the same dial-and-resolve controls as the call-center lister-verification
 * queue (ListerVerificationPanel), scoped here to tasks this advisor's own
 * cases touch.
 */

const SLA_STYLE: Record<'breached' | 'warning' | 'normal', string> = {
  breached: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
  warning: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  normal: 'bg-muted text-muted-foreground border-transparent',
};

const STATE_LABEL: Record<AvailabilityQueueRow['state'], string> = {
  pending_verification: 'Pending verification',
  checking: 'Checking',
  unresponsive_lister: 'Unresponsive lister',
};

function fmt(iso: string) {
  return new Date(iso).toLocaleString();
}

function PendingCard({ row }: { row: AvailabilityQueueRow }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-foreground truncate">{row.prospectName}</p>
          <Badge variant="outline" className={`shrink-0 font-medium ${SLA_STYLE.normal}`}>{STATE_LABEL[row.state]}</Badge>
        </div>
        <p className="text-xs text-muted-foreground">{row.listing.title} · {row.listing.subCity}</p>
        <p className="text-xs text-muted-foreground">Qualified {fmt(row.since)}</p>
        <Link href={`/admin/advisor/cases/${row.leadId}`}>
          <Button size="sm" variant="outline">
            Confirm availability <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}

function ChaseCard({ row, onDone }: { row: AvailabilityQueueRow; onDone: () => void }) {
  const [mode, setMode] = useState<'resolve' | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [pending, start] = useTransition();

  const reset = () => { setMode(null); setNote(''); setError(undefined); };

  const doAttempt = async (disposition: CallDisposition, callNote: string) => {
    const res = await logListerVerificationAttempt(row.taskId!, disposition, callNote);
    if (res.error) return { error: res.error.message };
    onDone();
    return { error: null };
  };

  const doResolve = (outcome: 'confirmed_available' | 'confirmed_unavailable' | 'unreachable') => {
    if (!note.trim()) { setError('A resolution note is required.'); return; }
    start(async () => {
      const res = await resolveListerVerificationTask(row.taskId!, outcome, note.trim());
      if (res.error) { setError(res.error.message); return; }
      onDone();
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-foreground truncate">{row.prospectName}</p>
          <Badge variant="outline" className={`shrink-0 font-medium ${SLA_STYLE[row.sla]}`}>{STATE_LABEL[row.state]}</Badge>
        </div>
        <p className="text-xs text-muted-foreground">{row.listing.title} · {row.listing.subCity}</p>
        <div className="text-xs text-muted-foreground grid grid-cols-2 gap-1">
          <span>Attempts: {row.attemptCount}</span>
          {row.slaDueAt && <span className="text-right">SLA due {fmt(row.slaDueAt)}</span>}
        </div>

        <CallOutcomeBar name={row.lister?.name ?? 'Lister'} phone={row.lister?.phone ?? null} label="Lister" notePlaceholder="What the lister said" onLog={doAttempt} disabled={pending} />

        <div className="flex flex-wrap gap-2 items-center">
          <Link href={`/admin/advisor/cases/${row.leadId}`} className="text-xs text-primary hover:underline inline-flex items-center gap-1">
            Open case <ArrowRight className="h-3 w-3" />
          </Link>
          {mode === null && (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setMode('resolve')}>Resolve</Button>
          )}
        </div>

        {mode === 'resolve' && (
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
        )}

        {error && <p className="text-xs text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}

export function AdvisorAvailabilityQueue({ rows }: { rows: AvailabilityQueueRow[] }) {
  const [, start] = useTransition();
  const refresh = () => start(() => window.location.reload());

  if (rows.length === 0) {
    return (
      <Card className="bg-card border-border shadow-none">
        <CardContent className="py-10 text-center text-muted-foreground flex flex-col items-center gap-2">
          <ShieldQuestion className="h-8 w-8 opacity-50" /> No availability checks pending on your cases right now.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((row) =>
        row.taskId ? (
          <ChaseCard key={row.leadId} row={row} onDone={refresh} />
        ) : (
          <PendingCard key={row.leadId} row={row} />
        ),
      )}
    </div>
  );
}
