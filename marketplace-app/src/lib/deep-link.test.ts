import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { isKnownRoute, resolveDeepLink } from '@/lib/deep-link';

const ID = '5f0c1b6e-0000-4000-8000-000000000001';

describe('every notification template opens a screen of this app (fixture written from the server catalog)', () => {
  const rows = JSON.parse(
    readFileSync(join(__dirname, '../../../packages/core-sdk/src/__fixtures__/notification-links.json'), 'utf8'),
  ) as { key: string; link: string; web: string }[];

  it('has the catalog in it', () => {
    expect(rows.length).toBeGreaterThanOrEqual(44);
  });

  it.each(rows.map((r) => [r.key, r.link] as const))('%s (%s) resolves', (key, link) => {
    const path = link.replace('{{entity_id}}', ID);
    const target = resolveDeepLink(path);
    expect([key, target]).not.toEqual([key, null]);
    expect(isKnownRoute(target as string)).toBe(true);
  });

  it('lands each family on the screen that explains it', () => {
    const target = (key: string) => {
      const row = rows.find((r) => r.key === key);
      return resolveDeepLink((row?.link ?? '').replace('{{entity_id}}', ID));
    };
    expect(target('message.new')).toBe(`/inbox/${ID}`);
    expect(target('message.digest')).toBe(`/inbox/${ID}`);
    expect(target('offer.countered')).toBe(`/inbox/${ID}`);
    expect(target('viewing.reminder_24h')).toBe(`/viewings/${ID}`);
    expect(target('order.confirmed')).toBe(`/orders/${ID}`);
    expect(target('listing.approved')).toBe(`/listing/${ID}`);
    expect(target('listing.rejected')).toBe(`/my-listings/${ID}`);
    expect(target('boost.started')).toBe(`/my-listings/${ID}`);
    expect(target('verification.approved')).toBe('/verification');
    expect(target('subscription.renewal_due')).toBe('/plan');
    expect(target('saved_search.alert')).toBe('/saved-searches');
    expect(target('account.suspended')).toBe('/account');
  });
});

describe('isKnownRoute', () => {
  it('opens the orders list and one order\'s payment screen', () => {
    expect(isKnownRoute('/orders/8f6c2f5e')).toBe(true);
    expect(isKnownRoute('/orders')).toBe(true);
    expect(isKnownRoute('/orders/')).toBe(false);
  });

  it('opens the Inbox tab and one conversation', () => {
    expect(isKnownRoute(`/inbox/${ID}`)).toBe(true);
    expect(isKnownRoute('/inbox')).toBe(true);
    expect(isKnownRoute('/inbox/')).toBe(false);
  });

  it('opens the lister area and the plan, invoice and agency screens', () => {
    for (const path of [
      '/my-listings',
      '/my-listings/new',
      '/my-listings/7b2c',
      '/my-listings/7b2c/edit',
      '/my-listings/7b2c/boost',
      '/my-listings/7b2c/renew',
      '/verification',
      '/verification/identity',
      '/plan',
      '/invoices',
      '/orders',
      '/become-agency',
      '/notification-settings',
      '/offers/7b2c',
      '/viewings/7b2c',
    ]) {
      expect([path, isKnownRoute(path)]).toEqual([path, true]);
    }
    expect(isKnownRoute('/my-listings/')).toBe(false);
    expect(isKnownRoute('/offers/')).toBe(false);
  });

  it('has a fixed depth: no extra segment rides along on a screen', () => {
    for (const path of [`/listing/${ID}/extra`, '/viewings/7b2c/confirm', '/plan/upgrade', '/my-listings/7b2c/other']) {
      expect([path, isKnownRoute(path)]).toEqual([path, false]);
    }
  });

  it('ignores a query string', () => {
    expect(isKnownRoute('/account?from=push')).toBe(true);
  });

  it('refuses the surfaces v2 removes', () => {
    for (const path of ['/requests', '/requests?from=push', '/appointments', '/appointments/9a1d', '/discounts', '/owner/offers']) {
      expect([path, isKnownRoute(path)]).toEqual([path, false]);
    }
  });
});

describe('resolveDeepLink', () => {
  it('maps the server spellings to this app\'s routes', () => {
    expect(resolveDeepLink('/account/verification')).toBe('/verification');
    expect(resolveDeepLink('/account/verification?from=push')).toBe('/verification?from=push');
    expect(resolveDeepLink('/owner')).toBe('/my-listings');
    expect(resolveDeepLink('/owner/new')).toBe('/my-listings/new');
    expect(resolveDeepLink('/owner/7b2c')).toBe('/my-listings/7b2c');
  });

  it('maps a path copied from the web', () => {
    expect(resolveDeepLink('/listings/7b2c')).toBe('/listing/7b2c');
    expect(resolveDeepLink('/dashboard/plan')).toBe('/plan');
    expect(resolveDeepLink('/dashboard/invoices')).toBe('/invoices');
    expect(resolveDeepLink('/dashboard/orders/7b2c')).toBe('/orders/7b2c');
    expect(resolveDeepLink('/dashboard/orders')).toBe('/orders');
    expect(resolveDeepLink('/account/notifications')).toBe('/notification-settings');
    expect(resolveDeepLink('/offers/received')).toBe('/offers');
    expect(resolveDeepLink('/viewings/received')).toBe('/viewings');
  });

  it('opens the Delete account screen from the portal\'s public address (R3.2)', () => {
    expect(resolveDeepLink('/account/delete')).toBe('/account-delete');
    expect(resolveDeepLink('/account/delete?from=store')).toBe('/account-delete?from=store');
    expect(isKnownRoute('/account-delete')).toBe(true);
    // One address, no extra segment: `/account/delete/now` is not the screen.
    expect(resolveDeepLink('/account/delete/now')).toBeNull();
  });

  it('passes a known route through untouched, query included', () => {
    expect(resolveDeepLink('/listing/7b2c')).toBe('/listing/7b2c');
    expect(resolveDeepLink('/viewings/7b2c?from=push')).toBe('/viewings/7b2c?from=push');
    expect(resolveDeepLink('/')).toBe('/');
  });

  it('drops what this build cannot open', () => {
    for (const path of [
      '/dashboard/listings/7b2c/edit',
      '/admin/requirements/abc',
      '/admin/offers/abc',
      '/owner/offers',
      '/owner/boost',
      '/requests',
      '/appointments/9a1d',
      '/nowhere',
      '',
    ]) {
      expect([path, resolveDeepLink(path)]).toEqual([path, null]);
    }
  });

  it('refuses a link that is not a plain path of this app', () => {
    for (const path of ['https://example.com/listing/1', '//evil.test/listing/1', 'listing/1', '/listing/../admin', '/listing/./1', '/a\\b', '/listing/1 2', 'javascript:alert(1)']) {
      expect([path, resolveDeepLink(path)]).toEqual([path, null]);
    }
  });
});
