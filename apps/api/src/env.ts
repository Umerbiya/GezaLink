/**
 * Environment the service refuses to start without.
 *
 * Phase 2 learned this the expensive way (phase-2-findings §4): without
 * `EMAIL_FROM` and a provider key, staff 2FA cannot complete and *nobody can sign
 * in to the portal at all* — a configuration failure that only shows up when a
 * real person tries to log in. The lesson generalises. Anything whose absence
 * turns into a silent authorization or delivery failure is checked here, at boot,
 * where the failure is a crash with a sentence in it rather than a 500 an hour
 * later.
 *
 * Checked at boot, and only in production for the ones a developer legitimately
 * runs without.
 */

import { parseSampleRate } from './observability/endpoint-usage.ts';

export type Env = {
  port: number;
  host: string;
  logLevel: string;
  /** Share of `/v1/*` requests that log an `endpoint_called` event (S0.6). 0 turns it off. */
  endpointSampleRate: number;
  portalOrigin: string | undefined;
  redisUrl: string | undefined;
  cronSecret: string | undefined;
  isProduction: boolean;
};

const FATAL_IN_PRODUCTION: Array<[string, string]> = [
  [
    'DATABASE_URL',
    'the pgBouncer pooler URL. Without it @Gezalink/database returns a no-op proxy that ' +
      'answers every query with an empty array — the service would boot, pass /health, ' +
      'and report "no listings" to every client.',
  ],
  [
    'BETTER_AUTH_SECRET',
    'signs session cookies and the cookie cache. Better Auth throws on its own in ' +
      'production, but failing here names the variable.',
  ],
  [
    'CRON_SECRET',
    'the only thing authenticating /internal/*. Absent, those routes refuse every ' +
      'request (see routes/internal) — which is the safe direction, and still a ' +
      'scheduler that silently does nothing.',
  ],
  [
    'PORTAL_ORIGIN',
    'the CORS allow-list. Absent, no browser origin is permitted and the portal ' +
      'cannot call this API at all.',
  ],
];

/**
 * `REDIS_URL` is deliberately **not** fatal.
 *
 * `enforceRatelimit()` has always no-opped without a configured store, and §3.6
 * says to keep "the same silent-no-op-in-dev behaviour". Making it fatal here
 * would also make it fatal for the portal, which does not run Redis locally. It
 * is warned about loudly in production instead, because rate limiting silently
 * off is a security-relevant difference and nobody reads a log line that is not
 * shouting.
 *
 * `DIRECT_URL` (Phase 5, `realtime/bus.ts`) is the same shape of decision, not
 * fatal here either — but for a different reason: `GET /v1/events` already
 * fails loud per-request (503) when it is missing, via `realtimeBus.ready()`,
 * so a boot-time crash would only turn one already-loud failure into two. It
 * still gets the same production warning, because "the bell never updates" is
 * exactly the kind of silent-looking failure this file exists to prevent
 * someone from discovering by accident.
 */
export function loadEnv(): Env {
  const isProduction = process.env.NODE_ENV === 'production';

  if (isProduction) {
    const missing = FATAL_IN_PRODUCTION.filter(([name]) => !process.env[name]);
    if (missing.length > 0) {
      throw new Error(
        `[api] refusing to start. Missing required environment:\n${missing
          .map(([name, why]) => `  - ${name}: ${why}`)
          .join('\n')}`,
      );
    }
    if (!process.env.REDIS_URL) {
      console.warn(
        '[api] WARNING: REDIS_URL is unset, so enforceRatelimit() is a no-op and every ' +
          'rate limit in packages/api is disabled. Set it, or accept that this deployment ' +
          'has no application-level rate limiting.',
      );
    }
    if (!process.env.DIRECT_URL) {
      console.warn(
        '[api] WARNING: DIRECT_URL is unset, so GET /v1/events (realtime SSE) will 503 on ' +
          'every request — LISTEN needs a direct, session-mode connection and cannot use the ' +
          'pgBouncer transaction pooler DATABASE_URL points at.',
      );
    }
  }

  return {
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? '0.0.0.0',
    logLevel: process.env.LOG_LEVEL ?? 'info',
    // Production samples; dev and CI log every call so a test or a smoke run can see its own request.
    endpointSampleRate: parseSampleRate(process.env.ENDPOINT_CALLED_SAMPLE_RATE, isProduction ? 0.25 : 1),
    portalOrigin: process.env.PORTAL_ORIGIN,
    redisUrl: process.env.REDIS_URL,
    cronSecret: process.env.CRON_SECRET,
    isProduction,
  };
}
