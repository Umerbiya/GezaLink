import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny in-memory stand-in for the four Lua/Redis commands the module uses,
// selected by script text. Enough to exercise the counting logic.
const store = new Map<string, { v: number | string; exp: number }>();
let now = 1_000_000;
const live = (k: string) => {
  const e = store.get(k);
  if (e && e.exp <= now) store.delete(k);
  return store.get(k);
};

vi.mock('../redis', () => ({
  redisEval: async (script: string, keys: string[], args: Array<string | number> = []) => {
    if (script.includes("'PTTL'")) {
      const e = live(keys[0]!);
      return e ? e.exp - now : -2;
    }
    if (script.includes("'INCR'")) {
      const [fail, lock] = keys as [string, string];
      const cur = live(fail);
      const n = ((cur?.v as number) ?? 0) + 1;
      store.set(fail, { v: n, exp: cur?.exp ?? now + Number(args[0]) });
      if (n >= Number(args[1])) {
        store.set(lock, { v: 1, exp: now + Number(args[0]) });
        store.delete(fail);
        return 1;
      }
      return 0;
    }
    if (script.includes("'DEL'")) return store.delete(keys[0]!) ? 1 : 0;
    if (script.includes("'SET'")) {
      store.set(keys[0]!, { v: 1, exp: now + Number(args[0]) });
      return 'OK';
    }
    return null;
  },
}));

import {
  LOGIN_LOCK_MS,
  clearFailedLogins,
  consumePasswordProof,
  loginLockRemainingMs,
  markPasswordVerified,
  recordFailedLogin,
} from '../login-lockout';

beforeEach(() => {
  store.clear();
  now = 1_000_000;
  process.env.REDIS_URL = 'redis://test';
});

describe('login lockout', () => {
  it('locks on the 5th failure, regardless of case, for 15 minutes', async () => {
    for (let i = 0; i < 4; i++) expect(await recordFailedLogin('A@x.com')).toBe(false);
    expect(await loginLockRemainingMs('a@x.com')).toBe(0);
    expect(await recordFailedLogin('a@X.com')).toBe(true);
    expect(await loginLockRemainingMs('a@x.com')).toBe(LOGIN_LOCK_MS);
    now += LOGIN_LOCK_MS + 1;
    expect(await loginLockRemainingMs('a@x.com')).toBe(0);
  });

  it('a correct password resets the streak', async () => {
    for (let i = 0; i < 4; i++) await recordFailedLogin('a@x.com');
    await clearFailedLogins('a@x.com');
    expect(await recordFailedLogin('a@x.com')).toBe(false);
  });

  it('does not lock other accounts', async () => {
    for (let i = 0; i < 5; i++) await recordFailedLogin('a@x.com');
    expect(await loginLockRemainingMs('b@x.com')).toBe(0);
  });
});

describe('password proof', () => {
  it('is one-shot', async () => {
    await markPasswordVerified('A@x.com');
    expect(await consumePasswordProof('a@x.com')).toBe(true);
    expect(await consumePasswordProof('a@x.com')).toBe(false);
  });
  it('demands nothing when Redis is not configured', async () => {
    delete process.env.REDIS_URL;
    expect(await consumePasswordProof('a@x.com')).toBe(true);
  });
});
