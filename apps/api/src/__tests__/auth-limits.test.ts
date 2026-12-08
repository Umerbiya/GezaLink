/**
 * S7.1: the shared-store windows in front of Better Auth (`auth-limits.ts`). A counting limiter stands in for Redis.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { AUTH_LIMITS, authRequestAllowed } from '../auth-limits.ts';

// The handler test below asks the real `/v1/auth/*` route; only the shared store is replaced.
const h = vi.hoisted(() => ({ allow: vi.fn(async (..._args: unknown[]) => true) }));
vi.mock('@Gezalink/api/redis', async (orig) => ({ ...(await orig<typeof import('@Gezalink/api/redis')>()), slidingWindowAllow: h.allow }));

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
  it('lets a path with no rule through without counting', async () => {
    const c = counter();
    expect(await authRequestAllowed('/get-session', {}, '1.1.1.1', c.allow)).toBe(true);
    expect(c.hits.size).toBe(0);
  });

  it('caps OTP texts per phone number at 3 in 10 minutes, whatever the IP and however the number is written', async () => {
    const c = counter();
    const send = (phone: string, ip: string) => authRequestAllowed('/phone-number/send-otp', { phoneNumber: phone }, ip, c.allow);
    expect(await send('+251911639555', '1.1.1.1')).toBe(true);
    expect(await send('0911639555', '2.2.2.2')).toBe(true);
    expect(await send('+251 911 639 555', '3.3.3.3')).toBe(true);
    expect(await send('911639555', '4.4.4.4')).toBe(false);
    // another number is its own window
    expect(await send('+251911000000', '5.5.5.5')).toBe(true);
  });

  it('caps one IP across many numbers (the SMS-pumping pattern)', async () => {
    const c = counter();
    const limit = AUTH_LIMITS['/phone-number/send-otp']!.perIp.limit;
    let allowed = 0;
    for (let i = 0; i < limit + 5; i++) {
      if (await authRequestAllowed('/phone-number/send-otp', { phoneNumber: `+2519${String(i).padStart(8, '0')}` }, '9.9.9.9', c.allow)) allowed++;
    }
    expect(allowed).toBe(limit);
  });

  it('keys email windows case-insensitively', async () => {
    const c = counter();
    const signIn = (email: string) => authRequestAllowed('/sign-in/email', { email, password: 'x' }, `ip-${email}`, c.allow);
    for (let i = 0; i < 10; i++) expect(await signIn(i % 2 ? 'A@Example.com' : 'a@example.com ')).toBe(true);
    expect(await signIn('a@EXAMPLE.com')).toBe(false);
  });

  it('a body without the identifier is left to Better Auth (only the IP window applies)', async () => {
    const c = counter();
    expect(await authRequestAllowed('/sign-up/email', {}, '1.1.1.1', c.allow)).toBe(true);
    expect(await authRequestAllowed('/sign-up/email', null, '1.1.1.1', c.allow)).toBe(true);
    expect([...c.hits.keys()]).toEqual(['ratelimit:account-create-ip:1.1.1.1']);
  });
});

describe('POST /v1/auth/* through the real server (dec-8 M1)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    process.env.CRON_SECRET ??= 'test-cron-secret';
    process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
    const { build } = await import('../server.ts');
    app = build();
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(() => h.allow.mockReset().mockResolvedValue(true));

  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });

  it('answers 429 on the SMS password-reset request when the per-phone window is full', async () => {
    h.allow.mockImplementation(async (key: unknown) => !String(key).startsWith('ratelimit:password-reset-sms:'));
    const res = await post('/v1/auth/phone-number/request-password-reset', { phoneNumber: '+251911639555' });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ data: null, error: 'rate_limited', message: 'rate_limited' });
  });

  it('limits a trailing-slash spelling too, and asks the store with failClosed for a code-sending path', async () => {
    h.allow.mockResolvedValue(false);
    const res = await post('/v1/auth/phone-number/send-otp/', { phoneNumber: '+251911639555' });
    expect(res.statusCode).toBe(429);
    expect(h.allow).toHaveBeenCalledWith(expect.stringContaining('otp-request-ip'), expect.any(Number), expect.any(Number), { failClosed: true });
  });

  it('does not limit a GET, and a ruled POST under its windows reaches Better Auth', async () => {
    h.allow.mockResolvedValue(false);
    expect((await app.inject({ method: 'GET', url: '/v1/auth/ok' })).statusCode).not.toBe(429);
    h.allow.mockResolvedValue(true);
    expect((await post('/v1/auth/phone-number/request-password-reset', { phoneNumber: '+251911639555' })).statusCode).not.toBe(429);
  });
});
