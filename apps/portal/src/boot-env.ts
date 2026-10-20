/**
 * Production boot check for the portal (P4.1, audit H2). The portal's counterpart
 * to `apps/api/src/env.ts`.
 *
 * Without `REDIS_URL`, `enforceRatelimit` and the per-account login lockout both
 * become silent no-ops, which leaves staff login open to credential stuffing with
 * no sign anything is wrong. In production that is a misconfiguration, so the
 * process exits with a clear message instead of running unprotected.
 */
export function assertPortalEnv(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  const missing: Array<[string, string]> = [];
  if (!env.REDIS_URL) {
    missing.push([
      'REDIS_URL',
      'rate limiting and the staff login lockout run on it; without it they silently do nothing',
    ]);
  }
  if (missing.length > 0) {
    throw new Error(
      `[portal] refusing to start. Missing required environment:\n${missing
        .map(([name, why]) => `  - ${name}: ${why}`)
        .join('\n')}`,
    );
  }
}
