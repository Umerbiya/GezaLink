import { describe, expect, it } from 'vitest';
import { ACCOUNT_LINK_FLAGS, plansOpen, visibleAccountLinks, type AccountHref } from './account-links';

const links = (Object.keys(ACCOUNT_LINK_FLAGS) as AccountHref[]).map((href) => ({ href }));
const ALL = { v2_messaging: true, v2_offers: true, v2_viewings: true, v2_billing: true, v2_subscriptions: true, v2_verification: true };
const hidden = (flags: Record<string, boolean>) => {
  const shown = new Set(visibleAccountLinks(links, flags).map((l) => l.href));
  return links.map((l) => l.href).filter((href) => !shown.has(href));
};

describe('visibleAccountLinks (dec-23 ACC-01)', () => {
  it('shows every link with every flag on', () => {
    expect(hidden(ALL)).toEqual([]);
  });

  it.each([
    ['v2_messaging', ['/inbox']],
    ['v2_verification', ['/account/verification']],
    ['v2_offers', ['/offers', '/offers/received']],
    ['v2_viewings', ['/viewings', '/viewings/received']],
    ['v2_billing', ['/dashboard/plan', '/dashboard/invoices']],
    ['v2_subscriptions', ['/dashboard/plan']],
  ])('with %s off, hides only its pages', (flag, expected) => {
    expect(hidden({ ...ALL, [flag]: false })).toEqual(expected);
  });

  it('treats a missing flag as off', () => {
    expect(hidden({})).toEqual(['/inbox', '/dashboard/plan', '/dashboard/invoices', '/offers', '/offers/received', '/viewings', '/viewings/received', '/account/verification']);
  });
});

describe('plansOpen (dec-23 ACC-04: the /pricing links)', () => {
  it('needs billing and subscriptions both', () => {
    expect(plansOpen(ALL)).toBe(true);
    expect(plansOpen({ ...ALL, v2_billing: false })).toBe(false);
    expect(plansOpen({ ...ALL, v2_subscriptions: false })).toBe(false);
  });
});
