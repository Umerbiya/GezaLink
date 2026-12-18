/**
 * dec-13 R5.6: when the signed cookie cache has aged out (5 minutes), the proxy asks `/api/auth/session-context` who the visitor is.
 * That call must go to this process on loopback in production. With `request.nextUrl.origin` (the public address plus the container's
 * own port, which nothing answers) it failed every time and every staff page after the 5th minute redirected to the login page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));
vi.mock('@Gezalink/auth/session-cookie', () => ({ hasSessionCookie: () => true, readPortalSession: async () => null }));
vi.mock('@Gezalink/auth/revocation', () => ({ checkRevoked: async () => 'allowed', isRevocationListConfigured: () => false }));

import { middleware } from './middleware';

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ userId: 'u1', role: 'admin', status: 'active' }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('PORT', '3000');
  vi.stubEnv('PORTAL_INTERNAL_ORIGIN', '');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the proxy re-reading a session whose cookie cache expired', () => {
  it('asks this process on loopback, not the public origin, and lets an active admin in', async () => {
    const res = await middleware(new NextRequest(new URL('/en/admin', 'https://gezalink.test'), { headers: { cookie: 'x=1' } }));
    expect(res.headers.get('location')).toBeNull();
    const sessionCalls = fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/api/auth/session-context'));
    expect(sessionCalls.length).toBeGreaterThan(0);
    for (const u of sessionCalls) expect(u).toBe('http://127.0.0.1:3000/api/auth/session-context');
  });

  it('sends the visitor to login when the lookup fails (fail closed)', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));
    const res = await middleware(new NextRequest(new URL('/en/admin', 'https://gezalink.test'), { headers: { cookie: 'x=1' } }));
    expect(res.headers.get('location')).toContain('/en/auth/login');
  });
});
