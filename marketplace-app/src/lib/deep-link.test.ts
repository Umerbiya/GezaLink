import { describe, expect, it } from '@jest/globals';

import { isKnownRoute, resolveDeepLink } from '@/lib/deep-link';

describe('isKnownRoute', () => {
  it('opens a posting fee\'s payment screen, which every order notice points at (S4.4)', () => {
    expect(isKnownRoute('/orders/8f6c2f5e')).toBe(true);
    expect(isKnownRoute('/orders')).toBe(false); // there is no list of orders yet
    expect(resolveDeepLink('/orders/8f6c2f5e')).toBe('/orders/8f6c2f5e');
  });

  it('opens the Inbox tab and one conversation, where a message push and the digest land (S5.6)', () => {
    const thread = '/inbox/5f0c1b6e-0000-4000-8000-000000000001';
    expect(isKnownRoute(thread)).toBe(true);
    expect(resolveDeepLink(thread)).toBe(thread);
    expect(isKnownRoute('/inbox')).toBe(true);
    expect(isKnownRoute('/inbox/')).toBe(false);
  });

  it('opens the screens the workflow notifications point at', () => {
    expect(isKnownRoute('/offers/7b2c')).toBe(true); // offer_draft_ready
  });

  it('refuses the surfaces v2 removes (requests, appointments, discounts, owner offers)', () => {
    for (const path of ['/requests', '/requests?from=push', '/appointments', '/appointments/9a1d', '/discounts', '/owner/offers']) {
      expect([path, isKnownRoute(path)]).toEqual([path, false]);
    }
  });

  it('refuses staff links that share the in_app_notifications table', () => {
    // requirement_assigned / showing_outcome_recorded go to the advisor with portal links.
    expect(isKnownRoute('/admin/requirements/abc')).toBe(false);
    expect(isKnownRoute('/admin/offers/abc')).toBe(false);
  });

  it('opens the lister area, and the old owner links that redirect into it', () => {
    for (const path of ['/my-listings', '/my-listings/new', '/my-listings/7b2c', '/my-listings/7b2c/edit', '/verification', '/verification/identity', '/owner', '/owner/7b2c']) {
      expect([path, isKnownRoute(path)]).toEqual([path, true]);
    }
    expect(isKnownRoute('/owner/boost')).toBe(false); // boosts return in Stage 4, on the v2 module
    expect(isKnownRoute('/my-listings/')).toBe(false);
  });

  it('maps the server verification link to the verification screen, and drops what it does not know', () => {
    expect(resolveDeepLink('/account/verification')).toBe('/verification');
    expect(resolveDeepLink('/account/verification?from=push')).toBe('/verification?from=push');
    expect(resolveDeepLink('/owner/7b2c')).toBe('/owner/7b2c');
    expect(resolveDeepLink('/listing/7b2c')).toBe('/listing/7b2c');
    expect(resolveDeepLink('/dashboard/listings/7b2c/edit')).toBeNull();
  });

  it('ignores a query string and rejects a bare dynamic prefix', () => {
    expect(isKnownRoute('/account?from=push')).toBe(true);
    expect(isKnownRoute('/offers/')).toBe(false);
  });
});
