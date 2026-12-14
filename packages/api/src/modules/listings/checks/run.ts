/**
 * One evaluation of the six checks of a listing (spec §2), and its record.
 *
 * `evaluateChecks` is pure. `runChecks` loads the facts, evaluates, and (when asked) writes the run to
 * `listing_moderation_checks` through `_record_listing_check_run`, which is how a lister can have their results stored without
 * being able to write one. A listing has many runs over its life; the newest is the current one.
 */

import { randomUUID } from 'node:crypto';

import type { Tx } from '../../../core/tx';
import type { ListingRecord, RevisionRecord } from '../queries';
import { checkDuplicateListing } from './duplicate-listing';
import { checkDuplicatePhotos } from './duplicate-photos';
import { loadFacts, snapshotOf } from './facts';
import { checkImageQuality } from './image-quality';
import { checkPriceSanity } from './price-sanity';
import { checkRequiredFields } from './required-fields';
import { checkTextPolicy } from './text-policy';
import { CHECK_NAMES, type CheckFacts, type CheckResult, type CheckStatus, type ListingSnapshot } from './types';

/** What started the run. `recheck` is a moderator asking again; `live_edit` is a wording edit of a live listing that the text policy warned about. */
export type CheckTrigger = 'submit' | 'resubmit' | 'renew' | 'material_edit' | 'recheck' | 'live_edit';

export interface CheckSummary {
  pass: number;
  warn: number;
  fail: number;
}

export interface CheckRun {
  run_id: string;
  trigger: CheckTrigger;
  results: CheckResult[];
  summary: CheckSummary;
}

export function summarize(results: ReadonlyArray<{ status: CheckStatus }>): CheckSummary {
  const out: CheckSummary = { pass: 0, warn: 0, fail: 0 };
  for (const r of results) out[r.status]++;
  return out;
}

/** The six results, in `CHECK_NAMES` order. */
export function evaluateChecks(listing: ListingSnapshot, facts: CheckFacts): CheckResult[] {
  const outcomes = {
    required_fields: checkRequiredFields(listing, facts.photos),
    text_policy: checkTextPolicy(listing, facts.textPolicy),
    duplicate_photos: checkDuplicatePhotos(facts.photos),
    duplicate_listing: checkDuplicateListing(listing, facts.siblings),
    price_sanity: checkPriceSanity(listing, facts.priceBand),
    image_quality: checkImageQuality(facts.photos),
  };
  return CHECK_NAMES.map((check) => ({ check, ...outcomes[check] }));
}

/**
 * Evaluates `rec` (with `revision` laid over it when there is one). `record: false` is a dry run for the wizard's review step:
 * the same answers, nothing stored.
 */
export async function runChecks(
  tx: Tx,
  rec: ListingRecord,
  opts: { trigger: CheckTrigger; revision?: RevisionRecord | null; record: boolean },
): Promise<CheckRun> {
  const snapshot = snapshotOf(rec, opts.revision);
  const facts = await loadFacts(tx, rec.owner_id, snapshot);
  const results = evaluateChecks(snapshot, facts);
  const run: CheckRun = { run_id: randomUUID(), trigger: opts.trigger, results, summary: summarize(results) };
  if (opts.record) {
    await tx.$queryRaw`
      SELECT public._record_listing_check_run(${rec.id}::uuid, ${run.run_id}::uuid, ${opts.trigger}::text,
                                              ${opts.revision?.id ?? null}::uuid, ${JSON.stringify(results)}::jsonb)`;
  }
  return run;
}

/**
 * A wording edit of a live listing came back `warn`: record a run of the checks as the listing now reads (the moderator's evidence)
 * and ask for one spot check. `_request_live_edit_spot_check` queues at most one open spot check per listing, so a lister who
 * edits again before a moderator looks adds a run and no queue row. Returns whether a row was queued.
 */
export async function requestLiveEditSpotCheck(tx: Tx, rec: ListingRecord): Promise<boolean> {
  const run = await runChecks(tx, rec, { trigger: 'live_edit', record: true });
  const rows = await tx.$queryRaw<{ queued: boolean }[]>`
    SELECT public._request_live_edit_spot_check(${rec.id}::uuid, ${run.run_id}::uuid) AS queued`;
  return rows[0]?.queued === true;
}
