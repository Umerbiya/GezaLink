/**
 * dec-13 R3.2: the proxy lets a guest open the public "Delete your account" page, and only that page under `/account`. Every other
 * `/account/*` path still sends a guest to the sign-in modal (a cookie-presence check), and a signed-in visitor is not affected.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const cookie = vi.hoisted(() => ({ present: false }));
vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));
vi.mock('@Gezalink/auth/session-cookie', () => ({ hasSessionCookie: () => cookie.present, readPortalSession: async () => null }));
vi.mock('@Gezalink/auth/revocation', () => ({ checkRevoked: async () => 'allowed', isRevocationListConfigured: () => false }));

import { middleware } from './middleware';

const req = (path: string) => new NextRequest(new URL(path, 'https://gezalink.test'), { method: 'GET' });

describe('a guest and /account', () => {
  it.each(['en', 'am'])('opens /%s/account/delete without signing in', async (locale) => {
    cookie.present = false;
    const res = await middleware(req(`/${locale}/account/delete`));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  it.each(['/en/account', '/en/account/profile', '/en/account/notifications', '/en/account/delete/now', '/en/account/deleted', '/en/dashboard'])(
    'still sends %s to the sign-in modal, remembering where they were going',
    async (path) => {
      cookie.present = false;
      const res = await middleware(req(path));
      expect(res.status).toBe(307);
      const to = new URL(res.headers.get('location') ?? '');
      expect(to.pathname).toBe('/en');
      expect(to.searchParams.get('signin')).toBe('1');
      expect(to.searchParams.get('redirect')).toBe(path.replace(/^\/en/, ''));
    },
  );

  it('lets a signed-in visitor open the same pages', async () => {
    cookie.present = true;
    for (const path of ['/en/account/delete', '/en/account/profile']) {
      const res = await middleware(req(path));
      expect([path, res.status]).toEqual([path, 200]);
    }
  });
});
