import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadEnv } from '../env.ts';

/** The variables loadEnv requires in production, so each case isolates the email check. */
const REQUIRED = {
  DATABASE_URL: 'postgres://u:p@pgbouncer:6543/db', BETTER_AUTH_SECRET: 'x'.repeat(40), CRON_SECRET: 'c',
  REDIS_URL: 'redis://r:6379', PORTAL_ORIGIN: 'https://gezalink.et', DIRECT_URL: 'postgres://u:p@pg:5432/db',
};
function prod(extra: Record<string, string> = {}) {
  vi.stubEnv('NODE_ENV', 'production');
  for (const [k, v] of Object.entries({ ...REQUIRED, EMAIL_DEV_RECIPIENT_OVERRIDE: '', EMAIL_ENABLED: '', ...extra })) vi.stubEnv(k, v);
}
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('loadEnv: email (AUD-010)', () => {
  it('refuses production when EMAIL_DEV_RECIPIENT_OVERRIDE is set, naming it', () => {
    prod({ EMAIL_DEV_RECIPIENT_OVERRIDE: 'x@y.test' });
    expect(() => loadEnv()).toThrow(/EMAIL_DEV_RECIPIENT_OVERRIDE/);
  });
  it('boots in production with the override empty', () => {
    prod();
    expect(() => loadEnv()).not.toThrow();
  });
  it('does not check the override outside production', () => {
    prod({ EMAIL_DEV_RECIPIENT_OVERRIDE: 'x@y.test' });
    vi.stubEnv('NODE_ENV', 'development');
    expect(() => loadEnv()).not.toThrow();
  });
  it('logs an error, and still boots, with EMAIL_ENABLED=false in production', () => {
    prod({ EMAIL_ENABLED: 'false' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => loadEnv()).not.toThrow();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('EMAIL_ENABLED=false'));
  });
  it('does not log an error when email is enabled', () => {
    prod({ EMAIL_ENABLED: 'true' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    loadEnv();
    expect(err).not.toHaveBeenCalled();
  });
});
