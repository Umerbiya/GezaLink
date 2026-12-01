import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ALL_STAFF,
  PORTAL_ROLES,
  REMOVED_ADMIN_PREFIXES,
  ROUTE_RULES,
  isPortalRole,
  isRemovedAdminRoute,
  isRouteAllowed,
  resolveRouteRule,
  routeAccess,
  type RouteAccess,
} from './route-rules';

/**
 * The v2 admin route table (spec `roles-and-permissions.md` §4, S1.6), tested the way the migration plan §2.8
 * asked for the v1 one: table-driven, one case per rule, per role.
 *
 * The table is written in v2 roles and the session carries the v1 enum until Stage 2, so every check runs
 * twice, once with the v2 role and once with the v1 value that maps to it (`super_admin` → admin, `city_admin`
 * → moderator, `city_finance` → finance). v2 S1.1 moved the removed surfaces into `REMOVED_ADMIN_PREFIXES` (a
 * 404 for every role) and S1.3 deleted their pages; the last blocks pin that.
 *
 * Four kinds of check, because the table has four ways to go wrong:
 *
 *   1. §4 itself: for each route and role, the exact access (full, read-only, none);
 *   2. every rule admits exactly the roles it lists, and refuses the rest;
 *   3. ordering: several rules exist ONLY to precede a broader one, and a first-match-wins table silently
 *      loses those if they are reordered;
 *   4. the rules reference real roles, so a typo cannot lock everyone out of a route while looking correct.
 */

type V2 = 'admin' | 'moderator' | 'finance';
const ROLES: V2[] = ['admin', 'moderator', 'finance'];
/** Each staff role and the v1 enum value the session still carries for it. */
const V1_OF: Record<V2, string> = { admin: 'super_admin', moderator: 'city_admin', finance: 'city_finance' };
const NOT_STAFF = ['user', 'tenant', 'local_broker', 'subcity_admin', 'intake_agent', 'advisor', 'call_center_agent', '', null, undefined];

/** Spec §4, row for row. `F` = full access, `R` = read-only, `-` = none. Columns: admin, moderator, finance. */
const SPEC_4: [route: string, admin: RouteAccess, moderator: RouteAccess, finance: RouteAccess][] = [
  ['/admin', 'full', 'full', 'full'],
  ['/admin/moderation/listings', 'full', 'full', 'none'],
  ['/admin/moderation/reports', 'full', 'full', 'none'],
  ['/admin/verifications', 'full', 'full', 'none'],
  ['/admin/users', 'full', 'full', 'read'],
  ['/admin/payments', 'full', 'none', 'full'],
  ['/admin/orders', 'full', 'none', 'full'],
  ['/admin/invoices', 'full', 'none', 'full'],
  ['/admin/revenue', 'full', 'none', 'full'],
  ['/admin/catalog', 'full', 'none', 'read'],
  ['/admin/plans', 'full', 'none', 'read'],
  ['/admin/bank-accounts', 'full', 'none', 'read'],
  ['/admin/staff', 'full', 'none', 'none'],
  ['/admin/locations', 'full', 'none', 'none'],
  ['/admin/settings', 'full', 'none', 'none'],
  ['/admin/flags', 'full', 'none', 'none'],
  ['/admin/audit', 'full', 'none', 'none'],
];

/** The v1 routes that stand in for a spec route, and the rule of the route they stand in for. */
const STAND_INS: [v1: string, standsFor: string][] = [
  ['/admin/listings', '/admin/moderation/listings'],
  ['/admin/listing-reports', '/admin/moderation/reports'],
  ['/admin/geography', '/admin/locations'],
  ['/admin/system-config', '/admin/settings'],
  ['/admin/listings/boost-requests', '/admin/payments'],
  ['/admin/system-config/boost-packages', '/admin/catalog'],
  ['/admin/system-config/payment-accounts', '/admin/bank-accounts'],
];

describe('spec §4: the route table, for each staff role', () => {
  for (const [route, ...expected] of SPEC_4) {
    for (const [i, role] of ROLES.entries()) {
      it(`${route} / ${role} → ${expected[i]}`, () => {
        expect(routeAccess(route, role)).toBe(expected[i]);
        expect(routeAccess(`${route}/some/deeper/page`, role)).toBe(expected[i]);
        // The session still carries the v1 value, which must land on the same answer.
        expect(routeAccess(route, V1_OF[role])).toBe(expected[i]);
        expect(isRouteAllowed(route, role)).toBe(expected[i] !== 'none');
      });
    }
  }

  for (const [v1, standsFor] of STAND_INS) {
    it(`${v1} carries the rule of ${standsFor}`, () => {
      for (const role of ROLES) {
        expect(routeAccess(v1, role), `${v1} / ${role}`).toBe(routeAccess(standsFor, role));
        expect(routeAccess(`${v1}/abc`, role), `${v1}/abc / ${role}`).toBe(routeAccess(standsFor, role));
      }
    });
  }

  it('the personal account page and the notifications are open to every staff role, though settings is Admin only', () => {
    for (const role of ROLES) {
      expect(routeAccess('/admin/settings/account', role), role).toBe('full');
      expect(routeAccess('/admin/notifications', role), role).toBe('full');
    }
    expect(routeAccess('/admin/settings', 'moderator')).toBe('none');
    expect(routeAccess('/admin/settings/profile', 'finance')).toBe('none');
  });

  it('an unknown admin path falls to the catch-all: any staff role', () => {
    for (const role of ROLES) expect(routeAccess('/admin/not-a-thing', role), role).toBe('full');
  });
});

describe('ROUTE_RULES: every rule, every role', () => {
  it('ends with the catch-all, which must be last or it shadows everything after it', () => {
    expect(ROUTE_RULES[ROUTE_RULES.length - 1]).toEqual({ prefix: '/admin', allowed: ALL_STAFF });
  });

  it('has no prefix twice', () => {
    const prefixes = ROUTE_RULES.map((r) => r.prefix);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it('only ever names the three staff roles, and never lists a role as both full and read-only', () => {
    for (const rule of ROUTE_RULES) {
      for (const role of [...rule.allowed, ...(rule.readOnly ?? [])]) {
        expect(PORTAL_ROLES.has(role), `${rule.prefix} names unknown role "${role}"`).toBe(true);
      }
      for (const role of rule.readOnly ?? []) expect(rule.allowed, `${rule.prefix} / ${role}`).not.toContain(role);
    }
  });

  // One case per rule, asserting the full split across the three roles.
  for (const rule of ROUTE_RULES) {
    it(`${rule.prefix} → full: ${rule.allowed.join(', ')}${rule.readOnly ? `; read: ${rule.readOnly.join(', ')}` : ''}`, () => {
      // The rule must be the one that actually matches its own prefix; if an earlier, broader rule catches it
      // first, this rule is dead code.
      expect(resolveRouteRule(rule.prefix)?.prefix).toBe(rule.prefix);

      for (const role of ROLES) {
        const expected: RouteAccess = rule.allowed.includes(role) ? 'full' : rule.readOnly?.includes(role) ? 'read' : 'none';
        expect(routeAccess(rule.prefix, role), `${rule.prefix} / ${role}`).toBe(expected);
      }
    });
  }
});

describe('first-match-wins ordering', () => {
  it('/admin/settings/account is carved OUT of the Admin-only /admin/settings', () => {
    expect(resolveRouteRule('/admin/settings/account')?.prefix).toBe('/admin/settings/account');
    expect(resolveRouteRule('/admin/settings')?.prefix).toBe('/admin/settings');
  });

  it('/admin/listings/boost-requests is carved OUT of the moderation /admin/listings', () => {
    expect(resolveRouteRule('/admin/listings/boost-requests')?.prefix).toBe('/admin/listings/boost-requests');
    expect(routeAccess('/admin/listings/boost-requests', 'moderator')).toBe('none');
    expect(routeAccess('/admin/listings/boost-requests', 'finance')).toBe('full');
    expect(routeAccess('/admin/listings/abc/edit', 'finance')).toBe('none');
  });

  it('the catalog and bank-account stand-ins are carved OUT of the Admin-only /admin/system-config', () => {
    for (const p of ['/admin/system-config/boost-packages', '/admin/system-config/payment-accounts']) {
      expect(resolveRouteRule(p)?.prefix).toBe(p);
      expect(routeAccess(p, 'finance'), p).toBe('read');
    }
    expect(routeAccess('/admin/system-config', 'finance')).toBe('none');
  });

  it('matches on a path-segment boundary, so a longer sibling is not swallowed', () => {
    expect(resolveRouteRule('/admin/users-export')?.prefix).toBe('/admin');
    expect(resolveRouteRule('/admin/users/abc')?.prefix).toBe('/admin/users');
    expect(resolveRouteRule('/admin/users/')?.prefix).toBe('/admin/users');
  });
});

/** v2 S1.1: the routes inventory §2 marks "Delete" are hidden for everyone. */
describe('removed admin routes (S1.1)', () => {
  const KEPT = ['/admin/listings', '/admin/listing-reports', '/admin/users', '/admin/geography', '/admin/system-config', '/admin/settings', '/admin/audit', '/admin/notifications', '/admin/unauthorized', '/admin', ...SPEC_4.map(([route]) => route)];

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

  it('a removed route is a 404 for every role, so it never reaches the table', () => {
    for (const prefix of REMOVED_ADMIN_PREFIXES) expect(isRemovedAdminRoute(`${prefix}/x`), prefix).toBe(true);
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
  it('admits exactly the three v2 staff roles: no user, no former staff role', () => {
    expect([...PORTAL_ROLES].sort()).toEqual(['admin', 'finance', 'moderator']);
    for (const role of NOT_STAFF) expect(isPortalRole(role), String(role)).toBe(false);
  });

  it('admits the v1 values that map to a staff role, so the session claims of today work', () => {
    for (const role of ['super_admin', 'city_admin', 'city_finance']) expect(isPortalRole(role), role).toBe(true);
    for (const role of ROLES) expect(isPortalRole(role), role).toBe(true);
  });

  it('admin reaches every rule, fully', () => {
    for (const rule of ROUTE_RULES) {
      expect(routeAccess(rule.prefix, 'admin'), rule.prefix).toBe('full');
      expect(routeAccess(rule.prefix, 'super_admin'), rule.prefix).toBe('full');
    }
  });

  it('a role that is not staff reaches nothing under /admin, and the three roles that lost staff access (R8) neither', () => {
    for (const rule of ROUTE_RULES) {
      for (const role of NOT_STAFF) {
        expect(routeAccess(rule.prefix, role), `${rule.prefix} / ${String(role)}`).toBe('none');
        expect(isRouteAllowed(rule.prefix, role), `${rule.prefix} / ${String(role)}`).toBe(false);
      }
    }
  });

  it('a read-only grant is only ever finance, and only on users, the catalog, plans and bank accounts', () => {
    const readOnly = ROUTE_RULES.filter((r) => r.readOnly?.length).map((r) => r.prefix).sort();
    expect(readOnly).toEqual([
      '/admin/bank-accounts', '/admin/catalog', '/admin/plans', '/admin/system-config/boost-packages',
      '/admin/system-config/payment-accounts', '/admin/users',
    ]);
    for (const rule of ROUTE_RULES) for (const role of rule.readOnly ?? []) expect(role).toBe('finance');
  });
});
