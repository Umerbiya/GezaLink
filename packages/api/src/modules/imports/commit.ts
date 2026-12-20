/**
 * `imports` — drives a confirmed (`committing`) batch to the end: commit each row's listing, attach each verified file, then finish the batch.
 * Safe to call again after a crash or a timeout: every step is idempotent on its row or media id, a finished row is skipped, and nothing is
 * created twice. A listing is made in its **own transaction** before its media is touched, so a failure partway never holds a half-made
 * listing: the next call sees a committed row and carries on with its files.
 *
 * `run` opens one transaction per unit of work (the caller binds it to `withUser` for the Admin), so a failing file cannot roll back the
 * listings already made.
 */
import { DomainError } from '../../core';
import type { Actor } from '../../core';
import { attachImportMediaFile, discardImportMediaFile } from './upload';
import { commitImportRow, getImportBatch, listImportRows, moveImportBatch } from './service';
import type { ImportMediaDeps } from './storage-port';

import type { RunTx } from './run-tx';
export type { RunTx };

export interface CommitProgress {
  /** Rows made or updated in this call, and rows found already done. */
  committed: number;
  unchanged: number;
  /** Rows the commit refused (a code each), left retryable. */
  failed: { row_id: string; external_ref: string; code: string }[];
  /** Rows that now wait for an Admin's decision (review required). */
  review_required: number;
  media_attached: number;
  /** Files the listing would not take (it was submitted, the limit, the same bytes already there). They were discarded. */
  media_dropped: { media_id: string; file_name: string; code: string }[];
  /** More work is left than this call's budget allowed: call again. */
  more: boolean;
  finished: boolean;
}

const PAGE = 100;

export async function runImportCommit(
  run: RunTx,
  actor: Actor,
  deps: ImportMediaDeps,
  batchId: string,
  opts: { budget?: number } = {},
): Promise<CommitProgress> {
  let budget = opts.budget ?? 200;
  const out: CommitProgress = { committed: 0, unchanged: 0, failed: [], review_required: 0, media_attached: 0, media_dropped: [], more: false, finished: false };

  const status = (await run((tx) => getImportBatch(tx, actor, batchId))).status;
  if (status === 'committed') return { ...out, finished: true };
  if (status !== 'committing') throw new DomainError('import_batch_not_committing');

  // 1. listings
  for (let offset = 0; ; offset += PAGE) {
    const page = await run((tx) => listImportRows(tx, actor, { batch_id: batchId, limit: PAGE, offset }));
    for (const r of page.items) {
      if (r.state === 'committed' || r.outcome === 'skipped') continue;
      if (r.outcome === 'review_required') {
        out.review_required++;
        continue;
      }
      if (r.outcome === 'failed' && r.error_code === 'validation_failed') continue;
      if (budget <= 0) {
        out.more = true;
        return out;
      }
      budget--;
      const res = await run((tx) => commitImportRow(tx, actor, r.id));
      if (res.outcome === 'failed') out.failed.push({ row_id: r.id, external_ref: r.external_ref, code: res.code ?? 'commit_failed' });
      else if (res.outcome === 'review_required') out.review_required++;
      else if (res.outcome === 'unchanged') out.unchanged++;
      else if (!res.repeated) out.committed++;
    }
    if (offset + PAGE >= page.total) break;
  }

  // 2. files of the rows that now have a listing
  for (let offset = 0; ; offset += PAGE) {
    const page = await run((tx) => listImportRows(tx, actor, { batch_id: batchId, limit: PAGE, offset }));
    for (const r of page.items) {
      if (r.state !== 'committed' || !r.listing_id) continue;
      for (const m of r.media.filter((x) => x.state === 'verified')) {
        if (budget <= 0) {
          out.more = true;
          return out;
        }
        budget--;
        try {
          await attachImportMediaFile(run, actor, deps, m.id);
          out.media_attached++;
        } catch (e) {
          // an unexpected failure (storage down) is retried by the next call, not recorded as a refusal
          if (!(e instanceof DomainError)) throw e;
          await discardImportMediaFile(run, actor, deps.storage, m.id);
          out.media_dropped.push({ media_id: m.id, file_name: m.file_name, code: e.code });
        }
      }
    }
    if (offset + PAGE >= page.total) break;
  }

  // 3. finish: only when nothing is left to do. Failed and review-required rows stay as they are; the batch can be retried.
  const finished = await run((tx) => moveImportBatch(tx, actor, { batch_id: batchId, to: 'committed' })).then(
    () => true,
    (e) => {
      if (e instanceof DomainError && (e.code === 'import_rows_pending' || e.code === 'import_media_pending')) return false;
      throw e;
    },
  );
  out.finished = finished;
  return out;
}
