import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ALL_STAFF,
  PORTAL_ROLES,
  REMOVED_ADMIN_PREFIXES,
  ROUTE_RULES,
  isRemovedAdminRoute,
  isRouteAllowed,
  resolveRouteRule,
} from './route-rules';

/**
 * Migration plan §2.8: "All 30+ ROUTE_RULES verified per role — table-driven test,
 * one case per rule."
 *
 * Phase 2 rewrote how the middleware establishes a caller's role (signed cookie
 * cache + Redis deny-list instead of an unverified cookie decode + a service-role
 * REST lookup). It did not change which roles may reach which routes — and this
 * file is what makes that claim checkable rather than asserted.
 *
 * v2 S1.3 deleted the pages behind the removed prefixes; the last describe block pins that on disk.
 *
 * v2 S1.1 cut the table down to the surfaces v2 keeps and moved the removed ones into
 * `REMOVED_ADMIN_PREFIXES` (a 404 for every role). Three kinds of check, because the table has three ways
 * to go wrong:
 *
 *   1. every rule admits exactly the roles it lists, and refuses the rest;
 *   2. ordering — several rules exist ONLY to precede a broader one, and a
 *      first-match-wins table silently loses those if they are reordered;
 *   3. the rules reference real roles, so a typo cannot lock everyone out of a
 *      route while looking correct.
 */

const ALL_ROLES = [...PORTAL_ROLES] as string[];

describe('ROUTE_RULES — every rule, every role', () => {
  it('has a rule for every kept admin surface plus the catch-all', () => {
    expect(ROUTE_RULES.map((r) => r.prefix)).toEqual([
      '/admin/listings',
      '/admin/geography',
      '/admin/system-config',
      '/admin/users/tenants',
      '/admin/users',
      '/admin/audit',
      '/admin/notifications',
      '/admin/listing-reports',
      '/admin',
    ]);
    // The catch-all must be last, or it shadows everything after it.
    expect(ROUTE_RULES[ROUTE_RULES.length - 1]).toEqual({ prefix: '/admin', allowed: ALL_STAFF });
  });

  it('only ever names roles that can actually sign in to the portal', () => {
    for (const rule of ROUTE_RULES) {
      for (const role of rule.allowed) {
        expect(PORTAL_ROLES.has(role), `${rule.prefix} names unknown role "${role}"`).toBe(true);
      }
    }
  });

  // One case per rule, asserting the full allow/deny split across all six roles.
  for (const rule of ROUTE_RULES) {
    it(`${rule.prefix} → ${rule.allowed.join(', ')}`, () => {
      // The rule must be the one that actually matches its own prefix; if an
      // earlier, broader rule catches it first, this rule is dead code.
      expect(resolveRouteRule(rule.prefix)?.prefix).toBe(rule.prefix);

      for (const role of ALL_ROLES) {
        const expected = rule.allowed.includes(role);
        expect(isRouteAllowed(rule.prefix, role), `${rule.prefix} / ${role}`).toBe(expected);
      }
    });
  }
});

describe('first-match-wins ordering', () => {
  it('/admin/users/tenants is carved OUT of the broader /admin/users grant to subcity_admin', () => {
    for (const role of ['super_admin', 'city_admin']) expect(isRouteAllowed('/admin/users/tenants', role), role).toBe(true);
    for (const role of ['subcity_admin', 'city_finance', 'advisor', 'intake_agent']) {
      expect(isRouteAllowed('/admin/users/tenants', role), role).toBe(false);
    }
    expect(isRouteAllowed('/admin/users/administrative', 'subcity_admin')).toBe(true);
  });

  it('nested listing pages fall under the /admin/listings rule, not the catch-all', () => {
    expect(resolveRouteRule('/admin/listings/abc')?.prefix).toBe('/admin/listings');
    expect(isRouteAllowed('/admin/listings/abc', 'advisor')).toBe(false);
  });
});

/** v2 S1.1: the routes inventory §2 marks "Delete" are hidden for everyone. */
describe('removed admin routes (S1.1)', () => {
  const KEPT = ['/admin/listings', '/admin/listing-reports', '/admin/users', '/admin/geography', '/admin/system-config', '/admin/settings', '/admin/audit', '/admin/notifications', '/admin/unauthorized', '/admin'];

  it('every removed prefix, and anything under it, is removed', () => {
    for (const prefix of REMOVED_ADMIN_PREFIXES) {
      expect(isRemovedAdminRoute(prefix), prefix).toBe(true);
      expect(isRemovedAdminRoute(`${prefix}/`), prefix).toBe(true);
      expect(isRemovedAdminRoute(`${prefix}/abc/edit`), prefix).toBe(true);
    }
  });

  it('covers the whole §2 delete list', () => {
    for (const name of [
      'advisor', 'intake', 'customers', 'requirements', 'follow-ups', 'schedule', 'showings', 'offers', 'agreements',
      'agreement-codes', 'transactions', 'payouts', 'commission', 'finance', 'lease-contracts', 'reservation-conflicts',
      'lister-verification', 'disputes', 'legacy', 'brokers', 'reports',
    ]) {
      expect(isRemovedAdminRoute(`/admin/${name}`), name).toBe(true);
    }
  });

  it('a kept route is never removed, and a removed prefix does not swallow a longer sibling', () => {
    for (const path of KEPT) expect(isRemovedAdminRoute(path), path).toBe(false);
    expect(isRemovedAdminRoute('/admin/listings/abc/close')).toBe(false);
    expect(isRemovedAdminRoute('/admin/finance-x')).toBe(false);
    expect(isRemovedAdminRoute('/admin/reportsx')).toBe(false);
  });

  it('no ROUTE_RULES entry admits a removed route by name', () => {
    for (const rule of ROUTE_RULES) {
      expect(isRemovedAdminRoute(rule.prefix), rule.prefix).toBe(false);
    }
  });
});

/** v2 S1.3: the 404 above is a backstop, not the only thing between a user and the old screens. */
describe('admin page tree (S1.3)', () => {
  const ADMIN_DIR = path.join(__dirname, '..', 'src', 'app', '[locale]', 'admin');
  const hasPage = (route: string) => existsSync(path.join(ADMIN_DIR, route.replace(/^\/admin\/?/, ''), 'page.tsx'));

  it('has no page left under a removed prefix', () => {
    for (const prefix of REMOVED_ADMIN_PREFIXES) {
      const dir = path.join(ADMIN_DIR, prefix.replace(/^\/admin\//, ''));
      expect(existsSync(dir), `${prefix} still has a directory in the page tree`).toBe(false);
    }
  });

  it('keeps a page for every kept admin surface', () => {
    for (const route of [
      '/admin', '/admin/listings', '/admin/listing-reports', '/admin/users/administrative', '/admin/users/tenants',
      '/admin/geography', '/admin/settings', '/admin/system-config', '/admin/audit', '/admin/notifications',
      '/admin/unauthorized',
    ]) {
      expect(hasPage(route), `${route} has no page.tsx`).toBe(true);
    }
  });

  it('has no deal-close screen under a listing', () => {
    expect(existsSync(path.join(ADMIN_DIR, 'listings', '[listingId]', 'close'))).toBe(false);
  });
});

describe('the roles themselves', () => {
  it('admits exactly the six portal staff roles — no tenant, no local_broker', () => {
    expect([...PORTAL_ROLES].sort()).toEqual(
      ['advisor', 'city_admin', 'city_finance', 'intake_agent', 'subcity_admin', 'super_admin'],
    );
    expect(PORTAL_ROLES.has('call_center_agent')).toBe(false);
    expect(PORTAL_ROLES.has('tenant')).toBe(false);
    expect(PORTAL_ROLES.has('local_broker')).toBe(false);
    expect(PORTAL_ROLES.has('direct_owner')).toBe(false);
  });

  it('super_admin reaches every rule', () => {
    for (const rule of ROUTE_RULES) {
      expect(isRouteAllowed(rule.prefix, 'super_admin'), rule.prefix).toBe(true);
    }
  });

  it('a non-staff role reaches nothing under /admin', () => {
    for (const rule of ROUTE_RULES) {
      expect(isRouteAllowed(rule.prefix, 'tenant'), rule.prefix).toBe(false);
      expect(isRouteAllowed(rule.prefix, 'local_broker'), rule.prefix).toBe(false);
    }
  });
});
