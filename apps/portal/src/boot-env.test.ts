import { describe, expect, it } from 'vitest';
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
