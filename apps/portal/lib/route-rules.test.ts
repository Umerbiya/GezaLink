import { describe, expect, it } from 'vitest';

import { ALL_STAFF, PORTAL_ROLES, ROUTE_RULES, isRouteAllowed, resolveRouteRule } from './route-rules';

/**
 * Migration plan §2.8: "All 30+ ROUTE_RULES verified per role — table-driven test,
 * one case per rule."
 *
 * Phase 2 rewrote how the middleware establishes a caller's role (signed cookie
 * cache + Redis deny-list instead of an unverified cookie decode + a service-role
 * REST lookup). It did not change which roles may reach which routes — and this
 * file is what makes that claim checkable rather than asserted.
 *
 * Three kinds of check, because the table has three ways to go wrong:
 *
 *   1. every rule admits exactly the roles it lists, and refuses the rest;
 *   2. ordering — several rules exist ONLY to precede a broader one, and a
 *      first-match-wins table silently loses those if they are reordered;
 *   3. the rules reference real roles, so a typo cannot lock everyone out of a
 *      route while looking correct.
 */

const ALL_ROLES = [...PORTAL_ROLES] as string[];

describe('ROUTE_RULES — every rule, every role', () => {
  it('has a rule for every admin surface plus the catch-all', () => {
    expect(ROUTE_RULES.length).toBeGreaterThanOrEqual(30);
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
  /**
   * Each of these pairs exists because a narrower rule must be consulted before a
   * broader one. They are the cases the table's own "must precede" comments call
   * out, and they are the ones a reordering would silently break — the broader
   * rule would simply start matching, and the narrower grant or restriction would
   * vanish with no error.
   */
  const cases: Array<{ path: string; allowed: string[]; denied: string[]; why: string }> = [
    {
      path: '/admin/commission/proposals',
      allowed: ['super_admin', 'city_admin'],
      denied: ['city_finance', 'subcity_admin', 'advisor', 'call_center_agent'],
      why: 'city_admin may propose overrides; /admin/commission itself is super_admin only',
    },
    {
      path: '/admin/users/tenants',
      allowed: ['super_admin', 'city_admin'],
      denied: ['subcity_admin', 'city_finance', 'advisor', 'call_center_agent'],
      why: 'the tenant directory is carved OUT of the broader /admin/users grant to subcity_admin',
    },
    {
      path: '/admin/reports/call-center',
      allowed: ['super_admin', 'city_admin', 'city_finance', 'call_center_agent'],
      denied: ['subcity_admin', 'advisor'],
      why: 'agents get their own self-scoped numbers; /admin/reports excludes them',
    },
    {
      path: '/admin/finance/verifications',
      allowed: ['super_admin', 'city_finance'],
      denied: ['city_admin', 'subcity_admin', 'advisor', 'call_center_agent'],
      why: 'finance-only actions are narrower than the /admin/finance tree',
    },
    {
      path: '/admin/call-center/offers',
      allowed: ['super_admin', 'call_center_agent', 'advisor', 'city_admin', 'subcity_admin'],
      denied: ['city_finance'],
      why: 'the advisor offer queue is broader than the agents-only /admin/call-center tree',
    },
    {
      path: '/admin/call-center/customers',
      allowed: ['super_admin', 'call_center_agent', 'advisor'],
      denied: ['city_admin', 'subcity_admin', 'city_finance'],
      why: 'city/subcity admins are deliberately excluded — these screens carry customer contact details',
    },
    {
      path: '/admin/call-center/settings',
      allowed: ['super_admin'],
      denied: ['call_center_agent', 'advisor', 'city_admin', 'subcity_admin', 'city_finance'],
      why: 'team SLA-adjacent settings are super_admin only, inside an agents-accessible tree',
    },
    {
      path: '/admin/call-center/tasks',
      allowed: ['super_admin', 'call_center_agent'],
      denied: ['advisor', 'city_admin', 'subcity_admin', 'city_finance'],
      why: 'deliberately NOT listed separately — it must fall through to the generic call-center rule',
    },
  ];

  for (const { path, allowed, denied, why } of cases) {
    it(`${path} — ${why}`, () => {
      for (const role of allowed) expect(isRouteAllowed(path, role), `${path} / ${role}`).toBe(true);
      for (const role of denied) expect(isRouteAllowed(path, role), `${path} / ${role}`).toBe(false);
    });
  }
});

describe('the roles themselves', () => {
  it('admits exactly the six portal staff roles — no tenant, no local_broker', () => {
    expect([...PORTAL_ROLES].sort()).toEqual(
      ['advisor', 'call_center_agent', 'city_admin', 'city_finance', 'subcity_admin', 'super_admin'],
    );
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
