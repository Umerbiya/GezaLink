import { describe, expect, it } from '@jest/globals';

import { isKnownRoute } from '@/lib/deep-link';

describe('isKnownRoute', () => {
  it('opens the screens the workflow notifications point at', () => {
    expect(isKnownRoute('/requests')).toBe(true);
    expect(isKnownRoute('/offers/7b2c')).toBe(true); // offer_draft_ready
    expect(isKnownRoute('/appointments/9a1d')).toBe(true);
  });

  it('refuses staff links that share the in_app_notifications table', () => {
    // requirement_assigned / showing_outcome_recorded go to the advisor with portal links.
    expect(isKnownRoute('/admin/requirements/abc')).toBe(false);
    expect(isKnownRoute('/admin/offers/abc')).toBe(false);
  });

  it('ignores a query string and rejects a bare dynamic prefix', () => {
    expect(isKnownRoute('/requests?from=push')).toBe(true);
    expect(isKnownRoute('/offers/')).toBe(false);
  });
});
