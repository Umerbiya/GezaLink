import { describe, expect, it } from 'vitest';

import { PORTAL_ROLES, REMOVED_ADMIN_PREFIXES, isRemovedAdminRoute, isRouteAllowed } from './route-rules';
import { buildNavSections, visibleNavSections } from './sidebar-nav';

const ROLES = [...PORTAL_ROLES];

/** Every route the v2 admin console keeps (removal-inventory §2), as the sidebar may link to it. */
const KEPT_HREFS = new Set([
  '/admin',
  '/admin/geography',
  '/admin/users/administrative',
  '/admin/users/tenants',
  '/admin/listings',
  '/admin/listing-reports',
  '/admin/audit',
  '/admin/notifications',
  '/admin/system-config',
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

    // S1.1 exit: "a smoke test as each v1 role shows only the kept routes".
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

  it('only ever names roles that can sign in to the portal', () => {
    for (const section of buildNavSections('super_admin')) {
      for (const item of section.items) {
        for (const r of item.allowedRoles) expect(PORTAL_ROLES.has(r), `${item.name} names "${r}"`).toBe(true);
      }
    }
  });

  it('every role has at least one entry, and every role keeps the dashboard, notifications and settings', () => {
    for (const role of ROLES) {
      const hrefs = visibleNavSections(role).flatMap((s) => s.items.map((i) => i.href));
      expect(hrefs, role).toEqual(expect.arrayContaining(['/admin', '/admin/notifications', '/admin/settings']));
    }
  });

  it('listing moderation is shown to management only', () => {
    for (const role of ROLES) {
      const hrefs = visibleNavSections(role).flatMap((s) => s.items.map((i) => i.href));
      const mgmt = ['super_admin', 'city_admin', 'subcity_admin'].includes(role);
      expect(hrefs.includes('/admin/listings'), role).toBe(mgmt);
      expect(hrefs.includes('/admin/listing-reports'), role).toBe(mgmt);
    }
  });
});
