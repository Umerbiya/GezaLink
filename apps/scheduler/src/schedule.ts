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
  | { kind: 'drain'; path: '/jobs/drain' };

export type ScheduleEntry = {
  cron: string;
  targets: ScheduleTarget[];
};

function job(name: string): ScheduleTarget {
  return { kind: 'job', job: name, path: `/cron/${name}` };
}

const drain: ScheduleTarget = { kind: 'drain', path: '/jobs/drain' };

export const SCHEDULE: ScheduleEntry[] = [
  { cron: '*/5 * * * *', targets: [job('inquiry-expiry'), drain] },
  { cron: '*/15 * * * *', targets: [job('showing-reminder'), job('notifications')] },
  // Offer SLA ghost ladder runs hourly so 12h/48h/5d transitions fire promptly.
  { cron: '0 * * * *', targets: [job('boost-expiry'), job('offer-expiry'), job('requirement-expiry')] },
  { cron: '15 * * * *', targets: [job('fomo-closeout')] },
  { cron: '20 * * * *', targets: [job('advisor-backfill')] },
  { cron: '30 * * * *', targets: [job('notify-saved-searches')] },
  { cron: '45 * * * *', targets: [job('reserve-expiry')] },
  { cron: '0 2 * * *', targets: [job('listing-lifecycle')] },
  { cron: '0 3 * * *', targets: [job('lease-renewal')] },
  { cron: '0 5 * * *', targets: [job('media-reconcile')] },
];

/** Every job name this table dispatches, for the parity test against `apps/api`. */
export const SCHEDULED_JOB_NAMES: string[] = SCHEDULE.flatMap((entry) =>
  entry.targets.filter((t): t is Extract<ScheduleTarget, { kind: 'job' }> => t.kind === 'job').map((t) => t.job),
);
