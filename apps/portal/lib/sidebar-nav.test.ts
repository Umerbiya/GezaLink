import { describe, expect, it } from 'vitest';

import { PORTAL_ROLES, isRouteAllowed } from './route-rules';
import { buildNavSections, visibleNavSections } from './sidebar-nav';

/**
 * stage-3.md Phase 3.1 acceptance: "No sidebar item shares an href with another
 * item under a different name." Checked per role, because the same route may
 * legitimately carry different labels for disjoint audiences ("My Requirements"
 * for an advisor, "Requirements" for management).
 */
const ROLES = [...PORTAL_ROLES];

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
  }

  it('only ever names roles that can sign in to the portal', () => {
    for (const section of buildNavSections('super_admin')) {
      for (const item of section.items) {
        for (const r of item.allowedRoles) expect(PORTAL_ROLES.has(r), `${item.name} names "${r}"`).toBe(true);
      }
    }
  });

  it('retired call-center and lead entries are gone', () => {
    const hrefs = buildNavSections('super_admin').flatMap((s) => s.items.map((i) => i.href));
    for (const href of hrefs) {
      expect(href.startsWith('/admin/call-center'), href).toBe(false);
      expect(href.startsWith('/admin/leads'), href).toBe(false);
      expect(href.startsWith('/admin/advisor/cases'), href).toBe(false);
      expect(href.startsWith('/admin/advisor/availability'), href).toBe(false);
      expect(href.startsWith('/admin/advisor/follow-ups'), href).toBe(false);
      expect(href.startsWith('/admin/advisor/offers'), href).toBe(false);
    }
    const names = buildNavSections('super_admin').flatMap((s) => s.items.map((i) => i.name));
    for (const gone of ['Call Requests', 'CC Dashboard', 'Interactions', 'My Tasks', 'Leads', 'My Cases', 'Availability', 'Advisor Queue', 'Offer Queue', 'CC Settings', "Advisors' Deals"]) {
      expect(names).not.toContain(gone);
    }
  });

  it('super_admin has explicit Showings and Schedule entries', () => {
    const hrefs = visibleNavSections('super_admin').flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).toContain('/admin/showings');
    expect(hrefs).toContain('/admin/schedule');
  });

  it('advisor reaches Schedule as "My Calendar" and Showings', () => {
    const items = visibleNavSections('advisor').flatMap((s) => s.items);
    expect(items.find((i) => i.href === '/admin/schedule')?.name).toBe('My Calendar');
    expect(items.some((i) => i.href === '/admin/showings')).toBe(true);
  });

  it('every role has at least one entry', () => {
    for (const role of ROLES) expect(visibleNavSections(role).length, role).toBeGreaterThan(0);
  });
});
