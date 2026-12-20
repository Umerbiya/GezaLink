/**
 * What happens to a listing the moment it enters `pending_review`: the six checks run and are recorded, and an eligible lister's
 * listing goes straight to `active` (spec §2, D14).
 *
 * Called by the doors that put a listing into review (`submitListing`, `renewListing`), after the status has moved. The
 * publish itself is `_auto_publish_listing`, the SQL door for that one edge: it re-reads the recorded run and refuses a run
 * that is not the newest, is incomplete, has a `fail` or more than one `warn`, or an owner with a take-down in 90 days. This
 * function decides; the database confirms.
 */

import type { Tx } from '../../../core/tx';
import { findListing } from '../queries';
import { expiryFrom } from '../rules';
import { autoPublishEligibility, loadOwnerStanding, shouldSpotCheck, type IneligibleReason } from './eligibility';
import { loadSpotCheckRate } from './facts';
import { runChecks, type CheckRun, type CheckTrigger } from './run';

export interface ReviewOutcome {
  run: CheckRun;
  auto_published: boolean;
  /** Why the listing is waiting for a moderator; empty when it was published. */
  reasons: IneligibleReason[];
  spot_checked: boolean;
}

export async function reviewInPending(
  tx: Tx,
  listingId: string,
  opts: { trigger: Extract<CheckTrigger, 'submit' | 'resubmit' | 'renew'>; slotDays: number; expiresAt?: Date; random?: number },
): Promise<ReviewOutcome> {
  const rec = await findListing(tx, listingId);
  if (!rec || rec.status !== 'pending_review') throw new Error(`reviewInPending: ${listingId} is not in pending_review`);

  const run = await runChecks(tx, rec, { trigger: opts.trigger, record: true });
  const standing = await loadOwnerStanding(tx, rec.owner_id);
  const hasVideo = (await tx.listingMedia.count({ where: { listing_id: rec.id, media_type: 'video', status: { not: 'failed' } } })) > 0;
  const decision = autoPublishEligibility({ results: run.results, ...standing, hasVideo });
  if (!decision.eligible) return { run, auto_published: false, reasons: decision.reasons, spot_checked: false };

  const spot = shouldSpotCheck(await loadSpotCheckRate(tx), opts.random);
  const rows = await tx.$queryRaw<{ published: boolean }[]>`
    SELECT public._auto_publish_listing(${rec.id}::uuid, ${run.run_id}::uuid, ${opts.expiresAt ?? expiryFrom(new Date(), opts.slotDays)}::timestamptz,
                                        ${spot}::boolean) AS published`;
  const published = rows[0]?.published === true;
  return { run, auto_published: published, reasons: [], spot_checked: published && spot };
}
