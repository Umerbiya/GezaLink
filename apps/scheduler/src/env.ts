/**
 * Environment the scheduler refuses to start without.
 *
 * Mirrors `apps/api/src/env.ts`'s reasoning: a missing `CRON_SECRET` here does
 * not crash loudly on its own — every dispatch would just come back 401 from
 * `apps/api`, forever, with nothing failing hard enough for anyone to notice
 * before offers stop expiring and boosts stop rotating. Check it at boot, in
 * one place, with a sentence.
 */

export type Env = {
  apiBaseUrl: string;
  cronSecret: string;
  requestTimeoutMs: number;
  logLevel: string;
  /** S7.2: where cron health alerts are POSTed as `{ "text": ... }` (a Slack, Mattermost or Discord-style incoming webhook). Optional: without it alerts are log lines only. */
  alertWebhookUrl: string | null;
};

const FATAL: Array<[string, string]> = [
  [
    'SCHEDULER_API_BASE_URL',
    'the origin of apps/api\'s /internal/* surface (e.g. http://api:4000 in ' +
      'Compose, http://localhost:4000 in dev). Without it there is nothing to call.',
  ],
  [
    'CRON_SECRET',
    'the only thing authenticating /internal/*. Must be byte-identical to ' +
      "apps/api's copy — a mismatch means every dispatch 401s, silently, forever.",
  ],
];

export function loadEnv(): Env {
  const missing = FATAL.filter(([name]) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(
      `[scheduler] refusing to start. Missing required environment:\n${missing
        .map(([name, why]) => `  - ${name}: ${why}`)
        .join('\n')}`,
    );
  }

  return {
    apiBaseUrl: process.env.SCHEDULER_API_BASE_URL!.replace(/\/+$/, ''),
    cronSecret: process.env.CRON_SECRET!,
    requestTimeoutMs: Number(process.env.SCHEDULER_REQUEST_TIMEOUT_MS ?? 30_000),
    logLevel: process.env.LOG_LEVEL ?? 'info',
    alertWebhookUrl: process.env.ALERT_WEBHOOK_URL || null,
  };
}
