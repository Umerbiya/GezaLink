import { describe, expect, it, vi } from 'vitest';
import { assertPortalEnv } from './boot-env';

describe('assertPortalEnv', () => {
  it('exits production without REDIS_URL, naming it', () => {
    expect(() => assertPortalEnv({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toThrow(/REDIS_URL/);
  });
  it('passes production with REDIS_URL', () => {
    expect(() =>
      assertPortalEnv({ NODE_ENV: 'production', REDIS_URL: 'redis://r:6379' } as NodeJS.ProcessEnv),
    ).not.toThrow();
  });
  it('does not require Redis outside production', () => {
    expect(() => assertPortalEnv({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).not.toThrow();
  });
});

describe('assertPortalEnv: email (AUD-010)', () => {
  const prod = { NODE_ENV: 'production', REDIS_URL: 'redis://r:6379' };
  it('refuses production when EMAIL_DEV_RECIPIENT_OVERRIDE is set, naming it', () => {
    expect(() =>
      assertPortalEnv({ ...prod, EMAIL_DEV_RECIPIENT_OVERRIDE: 'x@y.test' } as unknown as NodeJS.ProcessEnv),
    ).toThrow(/EMAIL_DEV_RECIPIENT_OVERRIDE/);
  });
  it('accepts an empty override', () => {
    expect(() =>
      assertPortalEnv({ ...prod, EMAIL_DEV_RECIPIENT_OVERRIDE: '' } as unknown as NodeJS.ProcessEnv),
    ).not.toThrow();
  });
  it('does not check the override outside production', () => {
    expect(() =>
      assertPortalEnv({ NODE_ENV: 'development', EMAIL_DEV_RECIPIENT_OVERRIDE: 'x@y.test' } as unknown as NodeJS.ProcessEnv),
    ).not.toThrow();
  });
  it('logs an error, and still boots, with EMAIL_ENABLED=false in production', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => assertPortalEnv({ ...prod, EMAIL_ENABLED: 'false' } as unknown as NodeJS.ProcessEnv)).not.toThrow();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('EMAIL_ENABLED=false'));
    err.mockRestore();
  });
  it('does not log when email is enabled, or outside production', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    assertPortalEnv({ ...prod, EMAIL_ENABLED: 'true' } as unknown as NodeJS.ProcessEnv);
    assertPortalEnv({ ...prod } as unknown as NodeJS.ProcessEnv);
    assertPortalEnv({ NODE_ENV: 'development', EMAIL_ENABLED: 'false' } as unknown as NodeJS.ProcessEnv);
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
});
