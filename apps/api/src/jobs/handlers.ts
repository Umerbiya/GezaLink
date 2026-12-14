/**
 * `job_outbox` handlers: kind -> function (Oct-19 plan P3.6).
 *
 * The drain (`./drain.ts`) claims rows and looks the kind up here. Three outcomes for a kind:
 *   - registered         the handler runs; success marks the row done, a throw releases it for
 *                        a retry (and parks it after MAX_ATTEMPTS, with its last error);
 *   - `erpnext.*`        no integration exists yet: the row is stamped `deferred_at` once and is
 *                        never claimed again, so it waits for replay instead of churning every
 *                        five minutes;
 *   - anything else      released unclaimed with an error, so a build that adds the handler
 *                        picks it up. It is counted in `/internal/jobs/stats`.
 *
 * Registered kinds: `listing_media.analyze` (S3.2, the pHash job), `notification.send` (S3.3, a moderator's decision told to
 * the lister; S4.4 adds the order and expiry notices) `listing.review` (S4.4, the automated checks of a listing whose fee was confirmed) and `invoice.render` (S4.7, the PDF of an invoice issued in the confirming transaction). `message.push` (S5.1, a chat message's push). `account.purge_auth` (R3.1, the login of a deleted account). The offer and viewing pushes arrive with S5.2 and S5.3.
 */

import { analyzeMediaJob } from './analyze-media.ts';
import { messagePushJob } from './message-push.ts';
import { purgeAccountJob } from './purge-account.ts';
import { renderInvoiceJob } from './render-invoice.ts';
import { reviewListingJob } from './review-listing.ts';
import { sendNotificationJob } from './send-notification.ts';

/** `jobId` lets a handler make its side effects idempotent: a job that is released and retried is the same job. */
export type JobHandler = (payload: Record<string, unknown>, ctx?: { jobId: string }) => Promise<void>;

export const MAX_ATTEMPTS = 5;

/**
 * A claim is a lease (dec-8 M2): a row claimed longer ago than this and neither done nor released is taken again by the next drain, and the
 * claim counts as an attempt, so a job whose process keeps dying is parked after MAX_ATTEMPTS like one that keeps throwing.
 *
 * It must exceed the longest a drain holds a row between its claim and its release. A drain claims its whole batch (50 rows by default,
 * 500 at most) and runs the handlers one after another, so the last row waits for the others: the slowest single handler is
 * `invoice.render` (two PDF renders and two private-bucket writes, seconds), and a default batch of them is well inside ten minutes. A row
 * that does outlive the lease runs twice, which the handlers allow (they are idempotent on `ctx.jobId`), at the cost of an attempt.
 */
export const OUTBOX_LEASE_MINUTES = 10;

/** Kinds with no integration yet. Replay later with `UPDATE job_outbox SET deferred_at = NULL`. */
export function isDeferredKind(kind: string): boolean {
  return kind.startsWith('erpnext.');
}

// The v1 offer and showing pushes went with their tables in S2.2. The v2 kinds (chat, offers, viewings, S5.x) register here.
export const JOB_HANDLERS: Record<string, JobHandler> = {
  'listing_media.analyze': analyzeMediaJob,
  'notification.send': sendNotificationJob,
  'listing.review': reviewListingJob,
  'invoice.render': renderInvoiceJob,
  // v2 S5.1: the push for a chat message, if the recipient has not read it, has not got the thread open, and was not pushed in the last two minutes.
  'message.push': messagePushJob,
  // R3.1: the login and the images of an account that was deleted (queued by `_delete_my_account`; idempotent).
  'account.purge_auth': purgeAccountJob,
};
