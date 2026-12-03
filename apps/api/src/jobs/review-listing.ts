/**
 * Job `listing.review` (S4.4): the automated checks of a listing whose posting fee Finance has just confirmed.
 *
 * Finance's confirmation (`_move_order`, `_attach_order_listings`) attaches the slot the order bought and moves the listing
 * `pending_payment -> pending_review` in one transaction, and queues this job. The checks run after the fee (decision D14), and as
 * the lister, because the checks' own SQL door admits the lister and staff, not Finance. The job therefore opens a transaction as
 * the listing's owner (`withUser`, so row security and `auth.uid()` are the lister's) and calls the one door for it,
 * `onOrderConfirmed`: the six checks and the auto-publish decision, or, for a renewal of content a moderator already approved,
 * straight back to `active`.
 *
 * Idempotent (a listing no longer in `pending_review` is left alone), so a retry after a failure never reviews twice. A listing or
 * an owner that is gone is a finished job. Anything else throws, so the drain retries it and parks it with the error after
 * `MAX_ATTEMPTS`; until then the listing waits in the moderator queue, which is where it would have gone anyway.
 */

import { isDomainError } from '@Gezalink/api/core';
import { onOrderConfirmed } from '@Gezalink/api/modules/listings';
import { withUser } from '@Gezalink/api/rpc-core';

const TRIGGERS = ['submit', 'resubmit', 'renew'] as const;
type Trigger = (typeof TRIGGERS)[number];

function str(payload: Record<string, unknown>, field: string): string {
  const v = payload[field];
  if (typeof v !== 'string' || !v) throw new Error(`listing.review: payload has no ${field}`);
  return v;
}

export async function reviewListingJob(payload: Record<string, unknown>): Promise<void> {
  const listingId = str(payload, 'listing_id');
  const ownerId = str(payload, 'owner_id');
  const trigger: Trigger = (TRIGGERS as readonly unknown[]).includes(payload.trigger) ? (payload.trigger as Trigger) : 'submit';
  try {
    await withUser({ id: ownerId }, (tx) => onOrderConfirmed(tx, { id: listingId, trigger }));
  } catch (e) {
    // the listing was archived or removed, or the account deleted, between the confirmation and the job: nothing left to review
    if (isDomainError(e) && e.code === 'not_found') return;
    throw e;
  }
}
