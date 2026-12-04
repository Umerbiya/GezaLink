/**
 * The schedule table — migration plan §12 (Phase 9), with two corrections
 * recorded in `docs/api/phase-9-findings.md` §1: `notifications` is included
 * (it was the plan's thirteenth, deliberately-deferred job, now portable —
 * see `packages/api/src/cron/notification-retry.ts`), and `jobs/drain` is a
 * distinct target, not a cron job name.
 *
 * Every `job` here must have a matching entry in `apps/api`'s
 * `CRON_JOBS` (`apps/api/src/routes/internal/index.ts`) — `schedule.test.ts`
 * asserts the two lists match so this table can't drift from what the API
 * actually serves.
 */

export type ScheduleTarget =
  | { kind: 'job'; job: string; path: `/cron/${string}` }
  | { kind: 'drain'; path: '/jobs/drain' | `/jobs/drain?kinds=${string}` };

export type ScheduleEntry = {
  cron: string;
  targets: ScheduleTarget[];
};

function job(name: string): ScheduleTarget {
  return { kind: 'job', job: name, path: `/cron/${name}` };
}

const drain: ScheduleTarget = { kind: 'drain', path: '/jobs/drain' };
// v2 S5.1: chat pushes are drained on their own, every minute, so "unread after a minute" is the push's first grace period.
const drainPushes: ScheduleTarget = { kind: 'drain', path: '/jobs/drain?kinds=message.push' };

export const SCHEDULE: ScheduleEntry[] = [
  { cron: '*/5 * * * *', targets: [drain] },
  { cron: '*/15 * * * *', targets: [job('notifications')] },
  { cron: '30 * * * *', targets: [job('notify-saved-searches')] },
  { cron: '0 2 * * *', targets: [job('listing-lifecycle')] },
  { cron: '0 5 * * *', targets: [job('media-reconcile')] },
  // v2 S3.4. The expiry run goes first so the reminder it sends and the revocation it makes are one pass; both before the cache.
  { cron: '0 3 * * *', targets: [job('verification-expiry')] },
  { cron: '0 4 * * *', targets: [job('badge-refresh')] },
  // v2 S4.2. Hourly: a 72h payment window needs finer granularity than the daily crons (the T-24h reminder would
  // otherwise miss its window by up to 23 hours on a once-a-day schedule).
  { cron: '0 * * * *', targets: [job('order-expiry')] },
  // v2 S4.5. Every five minutes, two past (the drain has the round ones): a queued Featured boost starts on its date and a boost that ended stops being a status. The run also
  // expires unspent stock (S4.3's entitlement-expiry, folded in) and, in the first run of each hour, refreshes the quality score.
  { cron: '2-57/5 * * * *', targets: [job('boost-expiry')] },
  // v2 S4.6. Hourly, at minute 7: a period that ended becomes past_due within the hour, and the T-7 / T-1 renewal orders and the month's
  // credits do not need finer granularity. After order-expiry (minute 0), so an expired renewal order is replaced in the same hour.
  { cron: '7 * * * *', targets: [job('subscription-cycle')] },
  // v2 S5.1. A push for a chat message is claimed within a minute of the send; the digest email for messages unread 12 hours is hourly.
  { cron: '* * * * *', targets: [drainPushes] },
  { cron: '17 * * * *', targets: [job('message-digest')] },
  // v2 S5.2. An open offer waits offer_response_hours (72 by default) for the other side; every 15 minutes (offset from the notifications retry) is early enough to tell them.
  { cron: '5,20,35,50 * * * *', targets: [job('offer-expiry')] },
  // v2 S5.3. The T-1h reminder must not arrive later than the hour, and a lister should be asked for the outcome soon after the slot: every 5 minutes, offset by four (distinct from the drain's and boost-expiry's).
  { cron: '4-59/5 * * * *', targets: [job('viewing-reminder')] },
  // v2 S5.4. The lister analytics may lag their events by an hour, so hourly at minute 12 (its own slot, between subscription-cycle at 7 and the digest at 17).
  { cron: '12 * * * *', targets: [job('stats-rollup')] },
];

/** Every job name this table dispatches, for the parity test against `apps/api`. */
export const SCHEDULED_JOB_NAMES: string[] = SCHEDULE.flatMap((entry) =>
  entry.targets.filter((t): t is Extract<ScheduleTarget, { kind: 'job' }> => t.kind === 'job').map((t) => t.job),
);
