/**
 * dec-8 M1: the auth rate-limit table is checked against the real Better Auth instance, not against itself.
 *
 * The S7.1 table keyed `/forget-password`, a path Better Auth 1.7.30 does not have, and left the SMS-sending
 * `/phone-number/request-password-reset` out; nothing noticed because nothing compared the table to the endpoints. This builds the
 * instance the portal and the API both mount, lists its paths, and fails when a path that sends or checks a code has no rule.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGezalinkAuth } from '@Gezalink/auth';

import { AUTH_LIMITS, GENERIC_POST_LIMIT, authRequestAllowed, normalizeAuthPath } from '../auth-limits';
import { __resetRedisForTests, slidingWindowAllow } from '../redis';

const noop = async () => {};
const instance = createGezalinkAuth({
  sendSms: noop,
  sendOtpEmail: noop,
  sendPasswordResetEmail: noop,
  sendVerifyEmailLink: noop,
  consumePasswordProof: async () => true,
} as never);
const livePaths = [...new Set(Object.values(instance.api as Record<string, { path?: string }>).map((e) => e.path).filter((p): p is string => Boolean(p)))].sort();

const SENSITIVE = /otp|password|verify|sign-in|sign-up|email/;

/**
 * A sensitive-looking path that is deliberately left to the generic per-IP window, and why. A new endpoint matching `SENSITIVE`
 * fails the test until it gets a rule or lands here with a reason.
 */
const GENERIC_BY_DESIGN: Record<string, string> = {
  '/change-password': 'needs a signed-in session and the current password; nobody to text or email',
  '/change-email': 'needs a signed-in session; the email-OTP change flow has its own rules',
  '/verify-password': 'needs a signed-in session',
  '/verify-email': 'a GET: the link in the email carries a signed token',
  '/reset-password/:token': 'a GET: the link in the email carries the token (GETs are never limited)',
  '/sign-in/social': 'starts an OAuth redirect; no code is sent',
  '/account-info': 'a read of the signed-in account',
};

describe('the auth limit table against the live Better Auth endpoints', () => {
  it('lists the endpoints it is meant to guard', () => {
    // a guard against the enumeration quietly returning nothing
    expect(livePaths).toEqual(expect.arrayContaining(['/phone-number/send-otp', '/phone-number/request-password-reset', '/request-password-reset', '/sign-in/email']));
  });

  it('has no rule for a path that does not exist', () => {
    const dead = Object.keys(AUTH_LIMITS).filter((p) => !livePaths.includes(p));
    expect(dead, `rules for paths Better Auth does not serve: ${dead.join(', ')}`).toEqual([]);
  });

  it('has a rule, or a stated reason, for every path that sends or checks a code or a password', () => {
    const missing = livePaths.filter((p) => SENSITIVE.test(p) && !(p in AUTH_LIMITS) && !(p in GENERIC_BY_DESIGN));
    expect(missing, `no AUTH_LIMITS rule and no GENERIC_BY_DESIGN reason: ${missing.join(', ')}`).toEqual([]);
  });

  it('keeps GENERIC_BY_DESIGN honest: every entry is a live path with no rule of its own', () => {
    for (const p of Object.keys(GENERIC_BY_DESIGN)) {
      expect(livePaths, p).toContain(p);
      expect(AUTH_LIMITS, p).not.toHaveProperty(p);
    }
  });

  it('fails closed on every path that sends an SMS or an email', () => {
    const sending = [
      '/phone-number/send-otp',
      '/phone-number/request-password-reset',
      '/email-otp/send-verification-otp',
      '/email-otp/request-password-reset',
      '/forget-password/email-otp',
      '/email-otp/request-email-change',
      '/request-password-reset',
      '/send-verification-email',
    ];
    for (const p of sending) expect(AUTH_LIMITS[p]?.failClosed, p).toBe(true);
    // and on nothing else: a sign-in must keep working through a Redis restart
    expect(Object.keys(AUTH_LIMITS).filter((p) => AUTH_LIMITS[p]!.failClosed && !sending.includes(p))).toEqual([]);
  });
});

function counter() {
  const hits = new Map<string, number>();
  const allow = async (key: string, limit: number) => {
    const n = (hits.get(key) ?? 0) + 1;
    hits.set(key, n);
    return n <= limit;
  };
  return { hits, allow };
}

describe('authRequestAllowed', () => {
  it('limits trailing-slash, double-slash, upper-case and percent-encoded spellings of a ruled path', async () => {
    for (const spelling of ['/phone-number/send-otp/', '//phone-number//send-otp', '/PHONE-Number/Send-OTP', '/phone-number/send%2Dotp', '/phone-number/send-otp//']) {
      const c = counter();
      const results: boolean[] = [];
      for (let i = 0; i < 4; i++) results.push(await authRequestAllowed(spelling, { phoneNumber: '+251911639555' }, `ip-${i}`, c.allow));
      expect(results, spelling).toEqual([true, true, true, false]);
    }
  });

  it('normalizes a path to one spelling', () => {
    expect(normalizeAuthPath('/Phone-Number//Send-Otp/?x=1')).toBe('/phone-number/send-otp');
    expect(normalizeAuthPath('')).toBe('/');
    expect(normalizeAuthPath('/%E0%A4%A')).toBe('/%e0%a4%a');
  });

  it('puts a POST with no rule under the generic per-IP window', async () => {
    const c = counter();
    let allowed = 0;
    for (let i = 0; i < GENERIC_POST_LIMIT.limit + 5; i++) if (await authRequestAllowed('/some/new/endpoint', {}, '9.9.9.9', c.allow)) allowed++;
    expect(allowed).toBe(GENERIC_POST_LIMIT.limit);
    expect([...c.hits.keys()]).toEqual(['ratelimit:auth-generic-ip:9.9.9.9']);
  });

  it.each(['/callback/google', '/callback/google/oauth-proxy', '/jwks', '/token', '/get-session', '/Get-Session/'])('never limits %s', async (p) => {
    const c = counter();
    expect(await authRequestAllowed(p, {}, '1.1.1.1', c.allow)).toBe(true);
    expect(c.hits.size).toBe(0);
  });

  it('keys a code-checking path on the phone and a reset-token path on the IP only', async () => {
    const c = counter();
    await authRequestAllowed('/phone-number/reset-password', { phoneNumber: '0911639555', newPassword: 'x' }, '1.1.1.1', c.allow);
    await authRequestAllowed('/reset-password', { token: 't', newPassword: 'x' }, '1.1.1.1', c.allow);
    // both share the IP window (hit twice); only the phone request adds a per-phone window
    expect([...c.hits]).toEqual([
      ['ratelimit:password-reset-verify-ip:1.1.1.1', 2],
      ['ratelimit:password-reset-verify:911639555', 1],
    ]);
  });

  it('keys an email change on the new address, so a victim address cannot be bombed through many accounts', async () => {
    const c = counter();
    for (let i = 0; i < 3; i++) expect(await authRequestAllowed('/email-otp/request-email-change', { newEmail: 'Victim@x.com' }, `ip-${i}`, c.allow)).toBe(true);
    expect(await authRequestAllowed('/email-otp/request-email-change', { newEmail: 'victim@X.com' }, 'ip-9', c.allow)).toBe(false);
  });

  it('hands failClosed to the store for a code-sending rule and not for a sign-in', async () => {
    const seen: Array<[string, boolean | undefined]> = [];
    const allow = async (key: string, _l: number, _w: number, opts?: { failClosed?: boolean }) => {
      seen.push([key, opts?.failClosed]);
      return true;
    };
    await authRequestAllowed('/phone-number/send-otp', { phoneNumber: '0911639555' }, '1.1.1.1', allow);
    await authRequestAllowed('/sign-in/email', { email: 'a@x.com' }, '1.1.1.1', allow);
    expect(seen.filter(([k]) => k.includes('otp-request')).every(([, f]) => f === true)).toBe(true);
    expect(seen.filter(([k]) => k.includes('password-signin')).every(([, f]) => f === undefined)).toBe(true);
  });
});

describe('a Redis outage', () => {
  const OLD = { url: process.env.REDIS_URL, env: process.env.NODE_ENV };

  beforeEach(() => {
    vi.resetModules();
    __resetRedisForTests();
  });
  afterEach(() => {
    if (OLD.url === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = OLD.url;
    vi.stubEnv('NODE_ENV', OLD.env ?? 'test');
    vi.doUnmock('ioredis');
    vi.restoreAllMocks();
    __resetRedisForTests();
  });

  async function withBrokenRedis() {
    process.env.REDIS_URL = 'redis://127.0.0.1:1';
    vi.doMock('ioredis', () => ({
      default: class {
        status = 'ready';
        on() {}
        once() {}
        async eval() {
          throw new Error('connection refused');
        }
        async quit() {}
      },
    }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const redis = await import('../redis');
    const limits = await import('../auth-limits');
    redis.__resetRedisForTests();
    return limits;
  }

  it('refuses a code-sending request and lets a sign-in through', async () => {
    const { authRequestAllowed: allowed } = await withBrokenRedis();
    expect(await allowed('/phone-number/send-otp', { phoneNumber: '0911639555' }, '1.1.1.1')).toBe(false);
    expect(await allowed('/request-password-reset', { email: 'a@x.com' }, '1.1.1.1')).toBe(false);
    expect(await allowed('/sign-in/email', { email: 'a@x.com' }, '1.1.1.1')).toBe(true);
    expect(await allowed('/some/new/endpoint', {}, '1.1.1.1')).toBe(true);
  });

  it('with no REDIS_URL: a code-sending window is closed in production and open in development', async () => {
    delete process.env.REDIS_URL;
    vi.stubEnv('NODE_ENV', 'production');
    expect(await slidingWindowAllow('k', 3, 1000, { failClosed: true })).toBe(false);
    expect(await slidingWindowAllow('k', 3, 1000)).toBe(true);
    __resetRedisForTests();
    vi.stubEnv('NODE_ENV', 'development');
    expect(await slidingWindowAllow('k', 3, 1000, { failClosed: true })).toBe(true);
  });
});
