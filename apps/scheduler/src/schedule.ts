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
  { cron: '*/5 * * * *', targets: [drain] },
  { cron: '*/15 * * * *', targets: [job('showing-reminder'), job('notifications')] },
  // Offer SLA ghost ladder runs hourly so 12h/48h/5d transitions fire promptly.
  { cron: '0 * * * *', targets: [job('boost-expiry'), job('offer-expiry')] },
  { cron: '30 * * * *', targets: [job('notify-saved-searches')] },
  { cron: '0 2 * * *', targets: [job('listing-lifecycle')] },
  { cron: '0 5 * * *', targets: [job('media-reconcile')] },
];

/**
 * v2 S1.1: crons for removed features. They are off the schedule but still served by `apps/api`
 * (`CRON_JOBS`), so the code is intact until S1.4 deletes it together with the job registrations.
 * `schedule.test.ts` requires scheduled ∪ disabled to equal what `apps/api` serves, so a job cannot be
 * dropped from the schedule by accident or linger here after its code is gone.
 */
export const DISABLED_JOB_NAMES: readonly string[] = [
  'advisor-backfill',
  'fomo-closeout',
  'inquiry-expiry',
  'lease-renewal',
  'requirement-expiry',
  'reserve-expiry',
];

/** Every job name this table dispatches, for the parity test against `apps/api`. */
export const SCHEDULED_JOB_NAMES: string[] = SCHEDULE.flatMap((entry) =>
  entry.targets.filter((t): t is Extract<ScheduleTarget, { kind: 'job' }> => t.kind === 'job').map((t) => t.job),
);
