/**
 * S6.6 and dec-13 R5.3 (F4): the proxy answers 410 for a listing that is gone and a real 404 for one that is hidden or unknown, and
 * nothing else. The lookup is mocked (`/api/listing-availability/<id>`); what is proved is the routing around it: which requests ask at
 * all, what each answer is rewritten to, how long an answer is remembered (a take-down must show within seconds, F4a), and that every
 * failure of the lookup leaves the page to decide (never a 410 or a 404 from a guess).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));
vi.mock('@Gezalink/auth/session-cookie', () => ({ hasSessionCookie: () => false, readPortalSession: async () => null }));
vi.mock('@Gezalink/auth/revocation', () => ({ checkRevoked: async () => 'allowed', isRevocationListConfigured: () => false }));

import { middleware } from './middleware';

const uid = () => crypto.randomUUID();
const req = (path: string, method = 'GET') => new NextRequest(new URL(path, 'https://gezalink.test'), { method });

let fetchMock: ReturnType<typeof vi.fn>;
const answer = (kind: string, ok = true) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ kind }), { status: ok ? 200 : 503 }));

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('the proxy and a gone listing', () => {
  it('rewrites a gone listing to the gone page with status 410, in the visitor’s locale', async () => {
    for (const locale of ['en', 'am']) {
      answer('gone');
      const res = await middleware(req(`/${locale}/listings/${uid()}`));
      expect(res.status).toBe(410);
      expect(res.headers.get('x-middleware-rewrite')).toBe(`https://gezalink.test/${locale}/gone`);
      expect(res.headers.get('x-robots-tag')).toBe('noindex');
    }
  });

  it.each(['hidden', 'missing'])('answers a %s listing with a real 404 (the page would stream a 200, F4b), in the visitor’s locale', async (kind) => {
    for (const locale of ['en', 'am']) {
      answer(kind);
      const res = await middleware(req(`/${locale}/listings/${uid()}`));
      expect(res.status).toBe(404);
      expect(res.headers.get('x-middleware-rewrite')).toBe(`https://gezalink.test/${locale}/listing-unavailable`);
      expect(res.headers.get('x-robots-tag')).toBe('noindex');
    }
  });

  it.each(['live', 'closed'])('leaves a %s listing to the page', async (kind) => {
    answer(kind);
    const res = await middleware(req(`/en/listings/${uid()}`));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it.each([
    ['a failing lookup', () => fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 }))],
    ['a lookup that throws', () => fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))],
    ['an answer that is not JSON', () => fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }))],
  ])('is never a 410 on %s', async (_name, arrange) => {
    arrange();
    const res = await middleware(req(`/en/listings/${uid()}`));
    expect(res.status).toBe(200);
  });

  describe('where the lookup goes (the real cause of F4, found on staging)', () => {
    afterEach(() => vi.unstubAllEnvs());
    const urlOfLookup = () => String((fetchMock.mock.calls[0] as [URL])[0]);

    it('in production asks this process on loopback, not the forwarded origin (behind the edge proxy that origin is unreachable)', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('PORT', '3000');
      const id = uid();
      answer('missing');
      const res = await middleware(req(`/en/listings/${id}`)); // the request says https://gezalink.test, as Traefik's headers would
      expect(res.status).toBe(404);
      expect(urlOfLookup()).toBe(`http://127.0.0.1:3000/api/listing-availability/${id}`);
    });

    it('honours PORTAL_INTERNAL_ORIGIN when it is set', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('PORTAL_INTERNAL_ORIGIN', 'http://portal:3000');
      const id = uid();
      answer('gone');
      await middleware(req(`/en/listings/${id}`));
      expect(urlOfLookup()).toBe(`http://portal:3000/api/listing-availability/${id}`);
    });

    it('outside production uses the request’s own origin (next dev, tests)', async () => {
      vi.stubEnv('NODE_ENV', 'development');
      const id = uid();
      answer('ok');
      await middleware(req(`/en/listings/${id}`));
      expect(urlOfLookup()).toBe(`https://gezalink.test/api/listing-availability/${id}`);
    });
  });

  describe('how long an answer is remembered (F4a)', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    it('keeps a gone answer for minutes: it is terminal, so a reload costs no lookup', async () => {
      const id = uid();
      answer('gone');
      expect((await middleware(req(`/en/listings/${id}`))).status).toBe(410);
      vi.advanceTimersByTime(4 * 60_000);
      expect((await middleware(req(`/en/listings/${id}`))).status).toBe(410);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('asks again within seconds after a live answer, so a take-down shows as 410 at once (it used to wait a minute)', async () => {
      const id = uid();
      answer('live');
      expect((await middleware(req(`/en/listings/${id}`))).status).toBe(200);
      vi.advanceTimersByTime(5_000);
      expect((await middleware(req(`/en/listings/${id}`))).status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1); // inside the window: no second lookup
      vi.advanceTimersByTime(6_000); // 11 s after the first answer
      answer('gone');
      const res = await middleware(req(`/en/listings/${id}`));
      expect(res.status).toBe(410);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('asks again within seconds after a hidden answer, so a resumed listing comes back', async () => {
      const id = uid();
      answer('hidden');
      expect((await middleware(req(`/en/listings/${id}`))).status).toBe(404);
      vi.advanceTimersByTime(11_000);
      answer('live');
      expect((await middleware(req(`/en/listings/${id}`))).status).toBe(200);
    });

    it('does not remember a failed lookup: the next request asks again', async () => {
      const id = uid();
      fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
      expect((await middleware(req(`/en/listings/${id}`))).status).toBe(200);
      answer('gone');
      expect((await middleware(req(`/en/listings/${id}`))).status).toBe(410);
    });
  });

  it('asks only for a listing address with a locale and a GET or HEAD; every other public view stays lookup-free', async () => {
    const id = uid();
    for (const [path, method] of [
      [`/listings/${id}`, 'GET'], // no locale: i18n redirects first
      [`/en/listings/${id}`, 'POST'],
      ['/en/listings', 'GET'],
      ['/en/listings/not-a-uuid', 'GET'],
      [`/en/listings/${id}/extra`, 'GET'],
      ['/en/addis-ababa/apartments-for-rent', 'GET'],
      ['/en', 'GET'],
    ] as const) {
      const res = await middleware(req(path, method));
      expect(res.status, `${method} ${path}`).toBe(200);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
