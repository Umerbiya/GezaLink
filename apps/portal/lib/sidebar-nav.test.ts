import { describe, expect, it } from 'vitest';

import { PORTAL_ROLES, REMOVED_ADMIN_PREFIXES, isRemovedAdminRoute, isRouteAllowed } from './route-rules';
import { buildNavSections, visibleNavSections } from './sidebar-nav';

const ROLES = [...PORTAL_ROLES];

/** Every route the v2 admin console keeps (removal-inventory §2), as the sidebar may link to it. */
const KEPT_HREFS = new Set([
  '/admin',
  '/admin/geography',
  '/admin/users',
  '/admin/staff',
  '/admin/imports',
  '/admin/flags',
  '/admin/system/jobs',
  '/admin/notifications/templates',
  '/admin/listings',
  '/admin/moderation/listings',
  '/admin/moderation/reports',
  '/admin/verifications',
  '/admin/payments',
  '/admin/orders',
  '/admin/invoices',
  '/admin/revenue',
  '/admin/catalog',
  '/admin/plans',
  '/admin/bank-accounts',
  '/admin/audit',
  '/admin/notifications',
  '/admin/settings',
]);

describe('sidebar navigation', () => {
  for (const role of ROLES) {
    const items = visibleNavSections(role).flatMap((s) => s.items);

    it(`${role}: no href is shown twice`, () => {
      const seen = new Map<string, string>();
      for (const item of items) {
        expect(seen.has(item.href), `${role} sees ${item.href} as both "${seen.get(item.href)}" and "${item.name}"`).toBe(false);
        seen.set(item.href, item.name);
      }
    });

    it(`${role}: every link shown is a route the middleware admits`, () => {
      for (const item of items) {
        expect(isRouteAllowed(item.href, role), `${role} is shown ${item.href} but cannot reach it`).toBe(true);
      }
    });

    // S1.1 exit: "a smoke test as each role shows only the kept routes".
    it(`${role}: shows only kept routes, none of them removed`, () => {
      for (const item of items) {
        expect(KEPT_HREFS.has(item.href), `${role} is shown ${item.href}`).toBe(true);
        expect(isRemovedAdminRoute(item.href), `${role} is shown removed ${item.href}`).toBe(false);
      }
    });

    it(`${role}: every removed route is a 404 and absent from the sidebar`, () => {
      for (const prefix of REMOVED_ADMIN_PREFIXES) {
        expect(isRemovedAdminRoute(`${prefix}/some-id`), `${role} ${prefix}`).toBe(true);
        expect(items.some((i) => i.href === prefix || i.href.startsWith(`${prefix}/`)), `${role} ${prefix}`).toBe(false);
      }
    });
  }

  it('the roles are the three v2 staff roles, and only those are ever named', () => {
    expect([...ROLES].sort()).toEqual(['admin', 'finance', 'moderator']);
    for (const section of buildNavSections()) {
      for (const item of section.items) {
        for (const r of item.allowedRoles) expect(PORTAL_ROLES.has(r), `${item.name} names "${r}"`).toBe(true);
      }
    }
  });

  it('a role that is not staff is shown nothing, including the v1 values (a pre-migration session is not mapped)', () => {
    for (const role of ['user', 'super_admin', 'city_admin', 'city_finance', 'tenant', 'local_broker', 'subcity_admin', 'intake_agent', 'advisor', 'nonsense', '']) {
      expect(visibleNavSections(role), role).toEqual([]);
    }
  });

  it('every role keeps the dashboard and notifications; only admin is shown settings, flags, audit, jobs, templates, locations and staff', () => {
    for (const role of ROLES) {
      const hrefs = visibleNavSections(role).flatMap((s) => s.items.map((i) => i.href));
      expect(hrefs, role).toEqual(expect.arrayContaining(['/admin', '/admin/notifications']));
      for (const href of ['/admin/settings', '/admin/flags', '/admin/audit', '/admin/system/jobs', '/admin/notifications/templates', '/admin/geography', '/admin/staff', '/admin/imports']) {
        expect(hrefs.includes(href), `${role} / ${href}`).toBe(role === 'admin');
      }
      // the v1 name of settings is a redirect now, never a link
      expect(hrefs.includes('/admin/system-config'), role).toBe(false);
    }
  });

  it('listing moderation is shown to admin and moderator, never to finance', () => {
    for (const role of ROLES) {
      const hrefs = visibleNavSections(role).flatMap((s) => s.items.map((i) => i.href));
      const moderates = role === 'admin' || role === 'moderator';
      expect(hrefs.includes('/admin/listings'), role).toBe(moderates);
      expect(hrefs.includes('/admin/moderation/listings'), role).toBe(moderates);
      expect(hrefs.includes('/admin/moderation/reports'), role).toBe(moderates);
      // S3.4: the verification queue is moderator work too
      expect(hrefs.includes('/admin/verifications'), role).toBe(moderates);
      // the v1 reports route only redirects; no one is shown it
      expect(hrefs.includes('/admin/listing-reports'), role).toBe(false);
    }
  });

  it('the members page is shown to all three (finance read-only)', () => {
    for (const role of ROLES) {
      const hrefs = visibleNavSections(role).flatMap((s) => s.items.map((i) => i.href));
      expect(hrefs.includes('/admin/users'), role).toBe(true);
    }
  });
});

// S6.1: the navigation, role by role, written out in full from spec/roles-and-permissions.md §4 and the stage plan's IA.
describe('the information architecture, per role (spec §4)', () => {
  const labels = (role: string) => visibleNavSections(role).map((s) => `${s.label}: ${s.items.map((i) => i.name).join(', ')}`);

  it('admin sees every section', () => {
    expect(labels('admin')).toEqual([
      'Overview: Dashboard',
      'Moderation: Listings, Reports, Verifications, All listings',
      'Payments: Queue, Orders, Invoices, Revenue',
      'Catalog: Prices, Plans, Bank accounts',
      'People: Users, Staff, Imports',
      'Platform: Locations, Settings, Flags, Audit, Jobs, Notifications, Templates',
    ]);
  });

  it('moderator sees moderation and members, and no money, no catalog, no platform settings', () => {
    expect(labels('moderator')).toEqual([
      'Overview: Dashboard',
      'Moderation: Listings, Reports, Verifications, All listings',
      'People: Users',
      'Platform: Notifications',
    ]);
  });

  it('finance sees payments, the catalog to read, and members to read', () => {
    expect(labels('finance')).toEqual([
      'Overview: Dashboard',
      'Payments: Queue, Orders, Invoices, Revenue',
      'Catalog: Prices, Plans, Bank accounts',
      'People: Users',
      'Platform: Notifications',
    ]);
  });

  it('a section header never appears with nothing under it', () => {
    for (const role of ROLES) for (const section of visibleNavSections(role)) expect(section.items.length, `${role} ${section.label}`).toBeGreaterThan(0);
  });
});
