import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  handler: vi.fn<(req: Request) => Promise<Response>>(async () => new Response('{"ok":true}', { status: 200 })),
  allow: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
}));

vi.mock('@Gezalink/api/auth-server', () => ({ auth: { handler: h.handler } }));
// Only the shared store is replaced: the real table and `authRequestAllowed` run.
vi.mock('@Gezalink/api/redis', async (orig) => ({ ...(await orig<typeof import('@Gezalink/api/redis')>()), slidingWindowAllow: h.allow }));
vi.mock('@Gezalink/api/ratelimit', () => ({
  // the real one (S7.1): the last X-Forwarded-For hop, the one the edge proxy appended
  clientIpFrom: (xff: string | null | undefined, fallback = '127.0.0.1') => (xff ?? '').split(',').map((x) => x.trim()).filter(Boolean).pop() ?? fallback,
}));

import { GET, POST } from './route';

const post = (path: string, body: unknown, xff = '1.2.3.4, 5.6.7.8') =>
  new Request(`http://localhost:3000/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': xff },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

beforeEach(() => {
  h.handler.mockClear();
  h.allow.mockReset().mockResolvedValue(true);
});

describe('POST /api/auth/*', () => {
  it('answers 429 on the SMS password-reset request when the per-phone window is full, and never reaches Better Auth', async () => {
    h.allow.mockImplementation(async (key: unknown) => !String(key).startsWith('ratelimit:password-reset-sms:'));
    const res = await POST(post('/phone-number/request-password-reset', { phoneNumber: '+251911639555' }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ data: null, error: 'rate_limited', message: 'rate_limited' });
    expect(h.handler).not.toHaveBeenCalled();
  });

  it('keys the IP window on the hop the edge proxy appended, not the client-supplied first one', async () => {
    await POST(post('/phone-number/send-otp', { phoneNumber: '+251911639555' }, '6.6.6.6, 5.6.7.8'));
    const keys = h.allow.mock.calls.map((c) => String(c[0]));
    expect(keys).toContain('ratelimit:otp-request-ip:5.6.7.8');
    expect(keys.some((k) => k.includes('6.6.6.6'))).toBe(false);
  });

  it('passes an allowed request on with its body still readable by Better Auth', async () => {
    const res = await POST(post('/sign-in/email', { email: 'A@x.com', password: 'pw' }));
    expect(res.status).toBe(200);
    expect(h.handler).toHaveBeenCalledTimes(1);
    expect(await h.handler.mock.calls[0]![0].json()).toEqual({ email: 'A@x.com', password: 'pw' });
  });

  it('limits a trailing-slash spelling and leaves an unreadable body to Better Auth', async () => {
    h.allow.mockResolvedValue(false);
    expect((await POST(post('/phone-number/send-otp/', { phoneNumber: '+251911639555' }))).status).toBe(429);
    h.allow.mockResolvedValue(true);
    expect((await POST(post('/phone-number/send-otp', 'not json'))).status).toBe(200);
  });

  it('refuses a code-sending request when the store cannot be asked and lets a sign-in through (failClosed is passed on)', async () => {
    h.allow.mockImplementation(async (_k: unknown, _l: unknown, _w: unknown, opts?: unknown) => !(opts as { failClosed?: boolean } | undefined)?.failClosed);
    expect((await POST(post('/phone-number/send-otp', { phoneNumber: '+251911639555' }))).status).toBe(429);
    expect((await POST(post('/sign-in/email', { email: 'a@x.com', password: 'pw' }))).status).toBe(200);
  });

  it('does not limit a GET', async () => {
    h.allow.mockResolvedValue(false);
    const res = await GET(new Request('http://localhost:3000/api/auth/get-session'));
    expect(res.status).toBe(200);
    expect(h.allow).not.toHaveBeenCalled();
  });
});
