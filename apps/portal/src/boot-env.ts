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
  if (env.EMAIL_DEV_RECIPIENT_OVERRIDE?.trim()) {
    throw new Error(
      '[portal] refusing to start. EMAIL_DEV_RECIPIENT_OVERRIDE is set in production: it would send every email ' +
        '(sign-in codes included) to that one address. Unset it. Staging uses a provider sandbox or EMAIL_ENABLED=false.',
    );
  }
  // Same reading as email/config.ts `flag()`: any non-empty value that is not 1/true/yes/on is off.
  const emailFlag = env.EMAIL_ENABLED?.trim().toLowerCase();
  if (emailFlag && !['1', 'true', 'yes', 'on'].includes(emailFlag)) {
    console.error(
      '[portal] ERROR: EMAIL_ENABLED=false in production. No email is sent, so the staff roles (emailed sign-in code) ' +
        'and every password reset cannot work.',
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `[portal] refusing to start. Missing required environment:\n${missing
        .map(([name, why]) => `  - ${name}: ${why}`)
        .join('\n')}`,
    );
  }
}
