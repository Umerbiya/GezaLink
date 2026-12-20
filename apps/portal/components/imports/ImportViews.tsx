import Link from 'next/link';
import type { ImportBatchDetail, ImportBatchSummary, ImportCounts, ImportRowView } from '@Gezalink/api/modules/imports';

import { Empty, Pager, Pill } from '@/components/finance/finance-bits';
import { when } from '@/lib/finance';
import {
  BATCH_STATUS_LABEL,
  BATCH_STATUS_TONE,
  OUTCOMES,
  OUTCOME_HELP,
  OUTCOME_LABEL,
  OUTCOME_TONE,
  ROWS_PAGE_SIZE,
  previewRow,
  problemText,
  reviewReasonText,
  type RowOutcome,
} from '@/lib/imports-console';
import { RowDecision } from './RowDecision';

const rowTotal = (c: ImportCounts) => Object.values(c.rows).reduce((a, b) => a + (b ?? 0), 0);

export function BatchesTable({ items }: { items: ImportBatchSummary[] }) {
  if (items.length === 0) {
    return <Empty title="No imports yet" body="Start one to bring an agency's listings in from a sheet." />;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">Agency</th>
            <th className="px-4 py-2 font-medium">Import</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Rows</th>
            <th className="px-4 py-2 font-medium">Started</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {items.map((b) => (
            <tr key={b.id} className="hover:bg-muted/30">
              <td className="px-4 py-2">
                <Link href={`/admin/imports/${b.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                  {b.business_name ?? b.owner_name}
                </Link>
              </td>
              <td className="px-4 py-2 text-muted-foreground">{b.label ?? b.file_name ?? '—'}</td>
              <td className="px-4 py-2">
                <Pill tone={BATCH_STATUS_TONE[b.status]}>{BATCH_STATUS_LABEL[b.status]}</Pill>
              </td>
              <td className="px-4 py-2 text-muted-foreground">
                {rowTotal(b.counts)}
                {b.counts.committed > 0 ? ` · ${b.counts.committed} imported` : ''}
              </td>
              <td className="px-4 py-2 text-muted-foreground">{when(b.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The batch's header: whose listings, what state, and the rollup of what the sheet would do. */
export function BatchHeader({ batch, activeOutcome }: { batch: ImportBatchDetail; activeOutcome?: RowOutcome }) {
  const total = rowTotal(batch.counts);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={BATCH_STATUS_TONE[batch.status]}>{BATCH_STATUS_LABEL[batch.status]}</Pill>
        <span className="text-sm text-muted-foreground">
          For <span className="font-medium text-foreground">{batch.business_name ?? batch.owner_name}</span> · started {when(batch.created_at)}
          {batch.committed_at ? ` · imported ${when(batch.committed_at)}` : ''}
        </span>
      </div>
      {!batch.owner_eligible ? (
        <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground">
          Nothing more can be imported for this account ({batch.owner_ineligible_reason?.replace(/_/g, ' ') ?? 'not eligible'}).
        </p>
      ) : null}
      {batch.rollback_summary ? (
        <p className="text-sm text-muted-foreground">
          Rolled back: {batch.rollback_summary.archived} archived, {batch.rollback_summary.kept_not_draft} kept (submitted since), {batch.rollback_summary.kept_edited} kept (edited by the agency).
        </p>
      ) : null}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" aria-label="What the sheet would do">
        {OUTCOMES.map((o) => {
          const n = batch.counts.rows[o] ?? 0;
          const on = activeOutcome === o;
          return (
            <li key={o}>
              <Link
                href={on ? `/admin/imports/${batch.id}` : `/admin/imports/${batch.id}?outcome=${o}`}
                title={OUTCOME_HELP[o]}
                aria-current={on ? 'true' : undefined}
                className={`block rounded-xl border px-3 py-2 hover:bg-muted/50 ${on ? 'border-foreground bg-muted' : 'border-border'}`}
              >
                <span className="block text-xl font-semibold tabular-nums text-foreground">{n}</span>
                <span className="block text-xs text-muted-foreground">{OUTCOME_LABEL[o]}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {total === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          {total} row{total === 1 ? '' : 's'} in the sheet. Select a count to filter the table.
        </p>
      )}
    </div>
  );
}

/** The dry run: one line per sheet row with the outcome, why, and anything wrong with it. */
export function RowsTable({
  batchId,
  items,
  total,
  page,
  hrefFor,
  locked,
}: {
  batchId: string;
  items: ImportRowView[];
  total: number;
  page: number;
  hrefFor: (page: number) => string;
  /** The batch is past draft: decisions can no longer be made. */
  locked: boolean;
}) {
  if (items.length === 0) {
    return <Empty title="No rows to show" body="Upload a sheet, or choose another filter." />;
  }
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Row</th>
              <th className="px-3 py-2 font-medium">Reference</th>
              <th className="px-3 py-2 font-medium">Listing</th>
              <th className="px-3 py-2 font-medium">Outcome</th>
              <th className="px-3 py-2 font-medium">Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border align-top">
            {items.map((r) => {
              const outcome = (r.outcome ?? 'skipped') as RowOutcome;
              const p = previewRow(r.content);
              const errors = [...(r.errors ?? [])];
              const warnings = [...(r.warnings ?? [])];
              return (
                <tr key={r.id}>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">{r.row_number}</td>
                  <td className="px-3 py-2 font-mono text-xs text-foreground">{r.external_ref}</td>
                  <td className="max-w-md px-3 py-2">
                    <p className="font-medium text-foreground">{p.title_en ?? p.title_am ?? 'No title'}</p>
                    {p.title_en && p.title_am ? (
                      <p className="text-foreground" lang="am">
                        {p.title_am}
                      </p>
                    ) : null}
                    {p.summary ? <p className="text-xs text-muted-foreground">{p.summary}</p> : null}
                  </td>
                  <td className="px-3 py-2">
                    <Pill tone={OUTCOME_TONE[outcome]} title={OUTCOME_HELP[outcome]}>
                      {OUTCOME_LABEL[outcome]}
                    </Pill>
                    {r.state === 'committed' ? <p className="mt-1 text-xs text-muted-foreground">Imported</p> : null}
                  </td>
                  <td className="space-y-1 px-3 py-2 text-xs">
                    {outcome === 'review_required' ? <p className="text-foreground">{reviewReasonText(r.plan_reason)}</p> : null}
                    {outcome === 'review_required' && r.state !== 'committed' ? (
                      <RowDecision batchId={batchId} rowId={r.id} reason={r.plan_reason} decision={r.decision} disabled={locked} />
                    ) : null}
                    {errors.map((e, i) => (
                      <p key={`e${i}`} className="text-red-700 dark:text-red-300">
                        {problemText(e)}
                      </p>
                    ))}
                    {r.error_code && errors.length === 0 ? <p className="text-red-700 dark:text-red-300">{r.error_detail ?? r.error_code}</p> : null}
                    {warnings.map((w, i) => (
                      <p key={`w${i}`} className="text-amber-700 dark:text-amber-300">
                        {problemText(w)}
                      </p>
                    ))}
                    {r.media.length > 0 ? <p className="text-muted-foreground">{r.media.length} file{r.media.length === 1 ? '' : 's'}</p> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} pageSize={ROWS_PAGE_SIZE} total={total} hrefFor={hrefFor} />
    </div>
  );
}

/** Shown in place of every screen while `v2_imports` is off. */
export function ImportsOff() {
  return (
    <div className="mx-auto max-w-xl py-10 text-center">
      <p className="text-sm font-medium text-foreground">Agent imports are switched off.</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Turn on the <span className="font-mono">v2_imports</span> flag in{' '}
        <Link href="/admin/flags" className="underline underline-offset-4">
          Feature flags
        </Link>{' '}
        to use this page.
      </p>
    </div>
  );
}
