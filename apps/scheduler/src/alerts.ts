/**
 * Cron health alerts (v2 S7.2).
 *
 * Every HEALTH_CRON tick the scheduler reads `GET /internal/cron/health` from apps/api (rules in `apps/api/src/cron-health.ts`) and
 * turns it into alerts here. `planAlerts` is pure: it takes what was last reported per subject (a job, the outbox, the health check
 * itself) and returns the messages to send now plus the new state, so a problem alerts once when it starts, again every
 * REPEAT_AFTER_MS while it lasts, and once more when it clears. Delivery is `index.ts`'s: a structured `error` log line always, and a
 * POST to `ALERT_WEBHOOK_URL` when it is set.
 */

export const HEALTH_CRON = '*/10 * * * *';
export const REPEAT_AFTER_MS = 6 * 60 * 60 * 1000;

/** The slice of apps/api's `CronHealthReport` the alerts read. */
export type HealthReport = {
  healthy: boolean;
  jobs: Array<{
    job: string;
    status: 'ok' | 'stale' | 'failing' | 'stuck';
    last_ok_at: string | null;
    last_error: string | null;
    consecutive_failures: number;
    consecutive_skips: number;
    lock_held_minutes: number | null;
  }>;
  outbox: {
    healthy: boolean;
    waiting_minutes: number | null;
    /** dec-13 R4.1. Optional so a scheduler deployed before apps/api reads an older report as "none parked". */
    deferred?: { count: number; oldest_at: string | null; by_kind: Record<string, number>; healthy: boolean };
  };
};

export type AlertState = Map<string, { problem: string; alertedAt: number }>;
export type Alert = { level: 'error' | 'info'; subject: string; text: string };

const HEALTH_CHECK = 'cron-health';
const OUTBOX = 'jobs/drain';
const PARKED = 'jobs/dead-letters';

function jobProblem(j: HealthReport['jobs'][number]): string | null {
  switch (j.status) {
    case 'ok':
      return null;
    case 'stale':
      return `stale: no successful run since ${j.last_ok_at ?? 'the log began'}`;
    case 'failing':
      return `failing: ${j.consecutive_failures} failed run(s) in a row${j.last_error ? ` (${j.last_error})` : ''}`;
    case 'stuck':
      return j.lock_held_minutes !== null
        ? `stuck: its lock has been held ${j.lock_held_minutes} min (${j.consecutive_skips} skipped run(s) in a row)`
        : `stuck: ${j.consecutive_skips} skipped runs in a row (the lock is held and nothing finishes)`;
  }
}

/** The kinds are listed so the message says what was lost; the page that replays them is `/admin/system/jobs`. */
function parkedProblem(parked: NonNullable<NonNullable<HealthReport['outbox']['deferred']>>): string {
  const kinds = Object.entries(parked.by_kind)
    .map(([kind, n]) => `${kind} x${n}`)
    .join(', ');
  return `parked: ${parked.count} job(s) gave up after their retries (${kinds}), the oldest since ${parked.oldest_at ?? 'unknown'}; replay or discard them at /admin/system/jobs`;
}

/**
 * `report` is `null` when the health check itself could not be read (`fetchError` says why); every job then keeps its last state, since
 * nothing is known about it.
 */
export function planAlerts(state: AlertState, report: HealthReport | null, now: number, fetchError: string | null = null): { alerts: Alert[]; state: AlertState } {
  const next: AlertState = new Map(state);
  const alerts: Alert[] = [];

  const observe = (subject: string, problem: string | null) => {
    const prev = next.get(subject);
    if (problem === null) {
      if (prev) {
        alerts.push({ level: 'info', subject, text: `[gezalink cron] RECOVERED ${subject} (was ${prev.problem})` });
        next.delete(subject);
      }
      return;
    }
    if (!prev || prev.problem.split(':')[0] !== problem.split(':')[0] || now - prev.alertedAt >= REPEAT_AFTER_MS) {
      alerts.push({ level: 'error', subject, text: `[gezalink cron] ${subject} ${problem}` });
      next.set(subject, { problem, alertedAt: now });
    }
  };

  if (report === null) {
    observe(HEALTH_CHECK, `unreachable: ${fetchError ?? 'no report'}`);
    return { alerts, state: next };
  }
  observe(HEALTH_CHECK, null);
  for (const j of report.jobs) observe(j.job, jobProblem(j));
  const parked = report.outbox.deferred;
  observe(PARKED, !parked || parked.healthy ? null : parkedProblem(parked));
  observe(OUTBOX, report.outbox.healthy ? null : `backlog: the oldest waiting job is ${report.outbox.waiting_minutes} min old`);
  return { alerts, state: next };
}
