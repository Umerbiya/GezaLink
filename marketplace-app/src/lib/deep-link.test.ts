import { describe, expect, it } from '@jest/globals';

import { isKnownRoute } from '@/lib/deep-link';

describe('isKnownRoute', () => {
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

  it('ignores a query string and rejects a bare dynamic prefix', () => {
    expect(isKnownRoute('/account?from=push')).toBe(true);
    expect(isKnownRoute('/offers/')).toBe(false);
  });
});
