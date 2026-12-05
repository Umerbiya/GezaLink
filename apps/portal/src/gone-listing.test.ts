/**
 * S6.6: the proxy answers 410 for a listing that is gone, and only then. The lookup is mocked (`/api/listing-availability/<id>`); what is
 * proved is the routing around it: which requests ask at all, what a gone listing is rewritten to, and that every failure of the lookup
 * leaves the page to decide (never a 410 from a guess).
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

  it.each(['live', 'closed', 'hidden', 'missing'])('leaves a %s listing to the page', async (kind) => {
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

  it('remembers an answer for a minute, so a reload costs no lookup', async () => {
    const id = uid();
    answer('gone');
    expect((await middleware(req(`/en/listings/${id}`))).status).toBe(410);
    expect((await middleware(req(`/en/listings/${id}`))).status).toBe(410);
    expect(fetchMock).toHaveBeenCalledTimes(1);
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
