/**
 * `apps/scheduler` — migration plan Phase 9 (§12).
 *
 * Replaces three schedulers (10 Cloudflare Cron Triggers via `cron-entry.ts`,
 * 5 `pg_cron` jobs, and an inert `vercel.json`) with one: a `node-cron`
 * process that POSTs `apps/api`'s `/internal/*` routes on the schedule in
 * `./schedule.ts`.
 *
 * Deliberately has **no** `@Gezalink/api`, `@Gezalink/database` or
 * `@Gezalink/auth` dependency. The cron *logic* already lives in
 * `packages/api/src/cron/*`, reachable from `apps/api`'s
 * `POST /internal/cron/:job` — this process only needs `fetch` and a clock.
 * That sidesteps the whole 'use server'/`next/*` import problem
 * `docs/api/phase-3-findings.md` §5 and `notifications.ts`'s header describe:
 * there is nothing here for those constraints to break.
 *
 * `SIGTERM`/`SIGINT` stop scheduling new ticks and let any in-flight dispatch
 * finish — a job that gets cut off mid-`fetch` just looks like a timeout to
 * `apps/api`, whose advisory lock (see `dispatch.ts`) makes that safe to retry
 * at the next tick.
 */

import cron from 'node-cron';

import { HEALTH_CRON, planAlerts, type AlertState } from './alerts.ts';
import { dispatch, fetchHealth, postAlert } from './dispatch.ts';
import { loadEnv } from './env.ts';
import { SCHEDULE } from './schedule.ts';

const env = loadEnv();

function log(level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ level, msg, time: new Date().toISOString(), ...extra }));
}

async function runEntry(cronExpr: string): Promise<void> {
  const entry = SCHEDULE.find((e) => e.cron === cronExpr);
  if (!entry) return;

  const results = await Promise.all(entry.targets.map((target) => dispatch(env, target)));

  for (const result of results) {
    const name = result.target.kind === 'job' ? result.target.job : 'jobs/drain';
    if (result.ok) {
      log('info', 'dispatch ok', { job: name, status: result.status, body: result.body });
    } else if (result.status === 429) {
      // Advisory lock contention — the previous run of this job is still going.
      // Expected under load, not a failure. See dispatch.ts.
      log('info', 'dispatch skipped (already running)', { job: name });
    } else {
      log('error', 'dispatch failed', { job: name, status: result.status, error: result.error, body: result.body });
    }
  }
}

const tasks = SCHEDULE.map((entry) =>
  cron.schedule(entry.cron, () => void runEntry(entry.cron), { name: entry.cron }),
);

// v2 S7.2: cron health alerts. The state lives in this process: a restart forgets what it already reported, so a problem that
// persists across a restart alerts once more, which errs on the side of telling someone.
let alertState: AlertState = new Map();
async function checkHealth(): Promise<void> {
  const { report, error } = await fetchHealth(env);
  const planned = planAlerts(alertState, report, Date.now(), error);
  alertState = planned.state;
  for (const alert of planned.alerts) {
    const delivered = await postAlert(env, alert.text);
    log(alert.level, alert.level === 'error' ? 'cron health alert' : 'cron health recovered', { subject: alert.subject, text: alert.text, delivered });
  }
}
tasks.push(cron.schedule(HEALTH_CRON, () => void checkHealth(), { name: 'cron-health' }));

log('info', 'scheduler started', {
  apiBaseUrl: env.apiBaseUrl,
  entries: SCHEDULE.length,
  alertWebhook: env.alertWebhookUrl ? 'set' : 'unset (alerts are log lines only)',
  jobs: SCHEDULE.flatMap((e) => e.targets.map((t) => (t.kind === 'job' ? t.job : 'jobs/drain'))),
});

async function shutdown(signal: string): Promise<void> {
  log('info', 'shutting down', { signal });
  for (const task of tasks) task.stop();
  process.exit(0);
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void shutdown(signal));
}

process.on('unhandledRejection', (reason) => {
  log('error', 'unhandled rejection; exiting', { error: reason instanceof Error ? reason.message : String(reason) });
  process.exit(1);
});
