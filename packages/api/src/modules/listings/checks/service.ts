/**
 * The check results as the people who use them see them: the lister's dry run and latest run, and a moderator's re-check.
 * The doors (`submitListing`, `renewListing`) and the edit path call `reviewInPending` / `runChecks` directly, after their own
 * `assertCan`.
 */

import { DomainError } from '../../../core/errors';
import { assertCan, type Actor } from '../../../core/permissions';
import type { Tx } from '../../../core/tx';
import { findListing, findPendingRevision } from '../queries';
import { runChecks, summarize, type CheckSummary } from './run';
import { CHECK_NAMES, type CheckResult } from './types';

export interface CheckReport {
  run_id: string | null;
  trigger: string | null;
  created_at: string | null;
  results: CheckResult[];
  summary: CheckSummary;
}

/** Owner-scoped read: row security returns only the caller's own listings (and staff's, for any), so another's is `not_found`. */
async function loadVisible(tx: Tx, id: string) {
  const rec = await findListing(tx, id);
  if (!rec || rec.deleted_at) throw new DomainError('not_found');
  return rec;
}

/**
 * The wizard's review step: the six checks on the listing as it stands now, stored nowhere. A listing that is not editable still
 * gets an answer (the lister may look at why it was rejected).
 */
export async function previewChecks(tx: Tx, actor: Actor, input: { id: string }): Promise<CheckReport> {
  // permissions: n/a — a read of the caller's own listing (a suspended lister keeps reads); stores nothing.
  void actor;
  const rec = await loadVisible(tx, input.id);
  const revision = await findPendingRevision(tx, rec.id);
  const run = await runChecks(tx, rec, { trigger: 'recheck', revision, record: false });
  return { run_id: null, trigger: null, created_at: null, results: run.results, summary: run.summary };
}

/** The newest recorded run of the lister's listing (what the moderator saw), or an empty report when it has none. */
export async function getLatestChecks(tx: Tx, actor: Actor, input: { id: string }): Promise<CheckReport> {
  // permissions: n/a — a read of the caller's own listing; row security hides everyone else's.
  void actor;
  const rec = await loadVisible(tx, input.id);
  const rows = await tx.listingModerationCheck.findMany({
    where: { listing_id: rec.id },
    orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    take: 6,
  });
  const latest = rows[0];
  if (!latest) return { run_id: null, trigger: null, created_at: null, results: [], summary: { pass: 0, warn: 0, fail: 0 } };
  const results = rows
    .filter((r) => r.run_id === latest.run_id)
    .map((r) => ({ check: r.check_name, status: r.status, details: (r.details ?? {}) as Record<string, unknown> }) as CheckResult)
    .sort((a, b) => CHECK_NAMES.indexOf(a.check) - CHECK_NAMES.indexOf(b.check)); // the documented order, whatever the read order
  return { run_id: latest.run_id, trigger: latest.trigger, created_at: latest.created_at.toISOString(), results, summary: summarize(results) };
}

/**
 * A moderator asks for the checks again and the new run is recorded (photos were analysed after submission, the market moved,
 * the lists changed). Nothing moves: approving is still the moderator's decision.
 */
export async function recheckListing(tx: Tx, actor: Actor, input: { id: string }): Promise<CheckReport> {
  const rec = await findListing(tx, input.id);
  if (!rec || rec.deleted_at) throw new DomainError('not_found');
  assertCan(actor, 'listing.approve', { listingOwnerId: rec.owner_id });
  const revision = await findPendingRevision(tx, rec.id);
  const run = await runChecks(tx, rec, { trigger: 'recheck', revision, record: true });
  return { run_id: run.run_id, trigger: run.trigger, created_at: new Date().toISOString(), results: run.results, summary: run.summary };
}
