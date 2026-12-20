'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { moveImportBatchAction, rollbackImportBatchAction, runImportCommitAction } from '@Gezalink/api/modules/imports/actions';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { importErrorText, leftOutNotice, type BatchControls, type RowOutcome } from '@/lib/imports-console';

interface Totals {
  committed: number;
  unchanged: number;
  media_attached: number;
  failed: { row_id: string; external_ref: string; code: string }[];
  review_required: number;
  media_dropped: { media_id: string; file_name: string; code: string }[];
}

const MAX_CALLS = 200;

/**
 * Import now, continue, cancel, roll back. The import is run in steps: each call does a bounded amount of work and says whether more is left,
 * so a long import never sits inside one request, and a closed tab only pauses it ("Continue the import" picks up where it stopped, and a
 * listing or a photo that is already in place is never made twice).
 */
export function BatchActions({
  batchId,
  controls,
  counts,
  writable,
}: {
  batchId: string;
  controls: BatchControls;
  counts: { rows: Partial<Record<RowOutcome, number>> };
  writable: number;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'running' | 'cancel' | 'rollback'>('idle');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const stop = useRef(false);

  const fail = (error: { code: string; message: string }) => {
    setMessage({ tone: 'error', text: importErrorText(error) });
    setPhase('idle');
    router.refresh();
  };

  const runLoop = async (moveFirst: boolean) => {
    stop.current = false;
    setMessage(null);
    setPhase('running');
    if (moveFirst) {
      const moved = await moveImportBatchAction({ batch_id: batchId, to: 'committing' });
      if (moved.error) return fail(moved.error);
      router.refresh();
    }
    const sum: Totals = { committed: 0, unchanged: 0, media_attached: 0, failed: [], review_required: 0, media_dropped: [] };
    for (let i = 0; i < MAX_CALLS; i++) {
      const step = await runImportCommitAction({ batch_id: batchId });
      if (step.error) {
        setTotals(sum);
        return fail(step.error);
      }
      const p = step.data;
      sum.committed += p.committed;
      sum.unchanged += p.unchanged;
      sum.media_attached += p.media_attached;
      sum.failed = p.failed;
      sum.review_required = p.review_required;
      sum.media_dropped.push(...p.media_dropped);
      setTotals({ ...sum, failed: [...sum.failed], media_dropped: [...sum.media_dropped] });
      if (p.finished || !p.more) {
        setMessage({
          tone: p.finished ? 'ok' : 'error',
          text: p.finished ? 'The import is finished. The listings are drafts owned by the agency.' : 'The import stopped before it finished. Continue it to retry what is left.',
        });
        setPhase('idle');
        router.refresh();
        return;
      }
      if (stop.current) break;
    }
    setMessage({ tone: 'error', text: 'The import is paused. Continue it to carry on where it stopped.' });
    setPhase('idle');
    router.refresh();
  };

  const cancel = async () => {
    const res = await moveImportBatchAction({ batch_id: batchId, to: 'cancelled', note: note.trim() || null });
    if (res.error) return fail(res.error);
    setPhase('idle');
    router.refresh();
  };

  const rollback = async () => {
    const res = await rollbackImportBatchAction({ batch_id: batchId, note: note.trim() || null });
    if (res.error) return fail(res.error);
    setMessage({
      tone: 'ok',
      text: `Rolled back. ${res.data.archived} listing${res.data.archived === 1 ? '' : 's'} archived; ${res.data.kept_not_draft} kept because they were submitted since; ${res.data.kept_edited} kept because the agency edited them.`,
    });
    setPhase('idle');
    router.refresh();
  };

  const busy = phase === 'running';
  const leftOut = leftOutNotice(counts);

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="text-sm font-semibold text-foreground">Import</h2>

      {phase === 'confirm' ? (
        <div className="space-y-3">
          <p className="text-sm text-foreground">
            {writable} listing{writable === 1 ? '' : 's'} will be created or updated as draft{writable === 1 ? '' : 's'} owned by the agency. Nothing is submitted, billed or published.
          </p>
          {leftOut ? <p className="text-sm text-muted-foreground">{leftOut}</p> : null}
          <div className="flex gap-2">
            <Button onClick={() => runLoop(true)}>Import now</Button>
            <Button variant="outline" onClick={() => setPhase('idle')}>
              Not yet
            </Button>
          </div>
        </div>
      ) : null}

      {phase === 'cancel' || phase === 'rollback' ? (
        <div className="space-y-3">
          <p className="text-sm text-foreground">
            {phase === 'cancel'
              ? 'Cancel this import? Nothing has been created, and its staged files are dropped.'
              : 'Roll back this import? Its listings are archived unless the agency has submitted or edited them since; those are kept.'}
          </p>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} placeholder="A note for the audit log (optional)" aria-label="Note" />
          <div className="flex gap-2">
            <Button variant="destructive" onClick={phase === 'cancel' ? cancel : rollback}>
              {phase === 'cancel' ? 'Cancel the import' : 'Roll back'}
            </Button>
            <Button variant="outline" onClick={() => setPhase('idle')}>
              Keep it
            </Button>
          </div>
        </div>
      ) : null}

      {phase === 'idle' || phase === 'running' ? (
        <div className="flex flex-wrap gap-2">
          {controls.canCommit ? (
            <Button onClick={() => setPhase('confirm')} disabled={busy}>
              Review and import
            </Button>
          ) : null}
          {controls.canResume ? (
            <Button onClick={() => runLoop(false)} disabled={busy}>
              {busy ? 'Importing…' : 'Continue the import'}
            </Button>
          ) : null}
          {controls.canCancel ? (
            <Button variant="outline" onClick={() => setPhase('cancel')} disabled={busy}>
              Cancel the import
            </Button>
          ) : null}
          {controls.canRollback ? (
            <Button variant="outline" onClick={() => setPhase('rollback')} disabled={busy}>
              Roll back
            </Button>
          ) : null}
          {busy ? (
            <Button variant="ghost" onClick={() => (stop.current = true)}>
              Pause after this step
            </Button>
          ) : null}
        </div>
      ) : null}

      {busy ? <p className="text-sm text-muted-foreground" role="status">Importing. Keep this page open; closing it only pauses the import.</p> : null}

      {totals ? (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
          <div><dt className="text-muted-foreground">Listings written</dt><dd className="font-medium">{totals.committed}</dd></div>
          <div><dt className="text-muted-foreground">Already in place</dt><dd className="font-medium">{totals.unchanged}</dd></div>
          <div><dt className="text-muted-foreground">Files attached</dt><dd className="font-medium">{totals.media_attached}</dd></div>
          <div><dt className="text-muted-foreground">Rows that failed</dt><dd className="font-medium">{totals.failed.length}</dd></div>
        </dl>
      ) : null}
      {totals && totals.failed.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
          {totals.failed.slice(0, 10).map((f) => (
            <li key={f.row_id}>
              {f.external_ref}: {importErrorText({ code: 'CONFLICT', message: f.code })}
            </li>
          ))}
        </ul>
      ) : null}
      {totals && totals.media_dropped.length > 0 ? (
        <p className="text-sm text-muted-foreground">{totals.media_dropped.length} file{totals.media_dropped.length === 1 ? ' was' : 's were'} left out because the listing would not take {totals.media_dropped.length === 1 ? 'it' : 'them'} (already submitted, over the limit, or the same file was already there).</p>
      ) : null}

      {message ? (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'text-sm text-destructive' : 'text-sm text-emerald-700 dark:text-emerald-300'}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
