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
      denied: ['city_finance', 'subcity_admin', 'advisor', 'intake_agent'],
      why: 'city_admin may propose overrides; /admin/commission itself is super_admin only',
    },
    {
      path: '/admin/users/tenants',
      allowed: ['super_admin', 'city_admin'],
      denied: ['subcity_admin', 'city_finance', 'advisor', 'intake_agent'],
      why: 'the tenant directory is carved OUT of the broader /admin/users grant to subcity_admin',
    },
    {
      path: '/admin/reports/intake',
      allowed: ['super_admin', 'city_admin', 'intake_agent'],
      denied: ['city_finance', 'subcity_admin', 'advisor'],
      why: 'intake agents get their own self-scoped numbers; /admin/reports excludes them',
    },
    {
      path: '/admin/reports/requirements',
      allowed: ['super_admin', 'city_admin'],
      denied: ['city_finance', 'subcity_admin', 'advisor', 'intake_agent'],
      why: 'the requirement funnel is management-only, narrower than the /admin/reports catalog',
    },
    {
      path: '/admin/finance/verifications',
      allowed: ['super_admin', 'city_finance'],
      denied: ['city_admin', 'subcity_admin', 'advisor', 'intake_agent'],
      why: 'finance-only actions are narrower than the /admin/finance tree',
    },
    {
      path: '/admin/intake/settings',
      allowed: ['super_admin'],
      denied: ['intake_agent', 'advisor', 'city_admin', 'subcity_admin', 'city_finance'],
      why: 'team SLA settings are super_admin only, inside an intake-accessible tree',
    },
    {
      path: '/admin/intake/inquiries/abc',
      allowed: ['super_admin', 'intake_agent'],
      denied: ['advisor', 'city_admin', 'subcity_admin', 'city_finance'],
      why: 'nested intake pages fall through to the intake rule, not the catch-all',
    },
  ];

  for (const { path, allowed, denied, why } of cases) {
    it(`${path} — ${why}`, () => {
      for (const role of allowed) expect(isRouteAllowed(path, role), `${path} / ${role}`).toBe(true);
      for (const role of denied) expect(isRouteAllowed(path, role), `${path} / ${role}`).toBe(false);
    });
  }
});

/**
 * stage-3.md Phase 3.1 route map: one assertion per row, covering the allowed set
 * AND which rule matched. The concrete path (with a dynamic segment where the map
 * has one) is resolved, so a row cannot pass by landing on the `/admin` catch-all.
 */
describe('Phase 3.1 route map', () => {
  const CRM = ['intake_agent', 'advisor', 'subcity_admin', 'city_admin', 'super_admin'];
  const rows: Array<{ path: string; matches: string; allowed: string[] }> = [
    { path: '/admin/intake', matches: '/admin/intake', allowed: ['intake_agent', 'super_admin'] },
    { path: '/admin/intake/inquiries/abc', matches: '/admin/intake', allowed: ['intake_agent', 'super_admin'] },
    { path: '/admin/intake/settings', matches: '/admin/intake/settings', allowed: ['super_admin'] },
    { path: '/admin/customers', matches: '/admin/customers', allowed: CRM },
    { path: '/admin/customers/abc', matches: '/admin/customers', allowed: CRM },
    { path: '/admin/requirements', matches: '/admin/requirements', allowed: CRM },
    { path: '/admin/requirements/abc', matches: '/admin/requirements', allowed: CRM },
    { path: '/admin/offers', matches: '/admin/offers', allowed: CRM },
    { path: '/admin/offers/abc', matches: '/admin/offers', allowed: CRM },
    { path: '/admin/follow-ups', matches: '/admin/follow-ups', allowed: ['intake_agent', 'advisor', 'super_admin'] },
    { path: '/admin/activity', matches: '/admin/activity', allowed: CRM },
    { path: '/admin/advisor', matches: '/admin/advisor', allowed: ['advisor', 'city_admin', 'subcity_admin', 'super_admin'] },
    { path: '/admin/advisor/deals', matches: '/admin/advisor', allowed: ['advisor', 'city_admin', 'subcity_admin', 'super_admin'] },
    { path: '/admin/advisor/reports', matches: '/admin/advisor', allowed: ['advisor', 'city_admin', 'subcity_admin', 'super_admin'] },
    { path: '/admin/showings', matches: '/admin/showings', allowed: ['advisor', 'subcity_admin', 'city_admin', 'super_admin'] },
    { path: '/admin/showings/abc', matches: '/admin/showings', allowed: ['advisor', 'subcity_admin', 'city_admin', 'super_admin'] },
    { path: '/admin/schedule', matches: '/admin/schedule', allowed: ['advisor', 'subcity_admin', 'city_admin', 'super_admin'] },
    { path: '/admin/schedule/showings/abc', matches: '/admin/schedule', allowed: ['advisor', 'subcity_admin', 'city_admin', 'super_admin'] },
    { path: '/admin/listings/abc/close', matches: '/admin/listings', allowed: ['subcity_admin', 'city_admin', 'super_admin'] },
    { path: '/admin/agreements/abc', matches: '/admin/agreements', allowed: ['advisor', 'subcity_admin', 'city_admin', 'super_admin'] },
    { path: '/admin/agreement-codes', matches: '/admin/agreement-codes', allowed: ['city_admin', 'super_admin'] },
    { path: '/admin/lister-verification', matches: '/admin/lister-verification', allowed: ['intake_agent', 'advisor', 'super_admin'] },
    { path: '/admin/reports/requirements', matches: '/admin/reports/requirements', allowed: ['super_admin', 'city_admin'] },
    { path: '/admin/reports/intake', matches: '/admin/reports/intake', allowed: ['super_admin', 'city_admin', 'intake_agent'] },
    { path: '/admin/lease-contracts', matches: '/admin/lease-contracts', allowed: ['city_admin', 'subcity_admin', 'super_admin'] },
    { path: '/admin/legacy/leads/abc', matches: '/admin/legacy', allowed: ALL_STAFF },
  ];

  for (const { path, matches, allowed } of rows) {
    it(`${path} → rule ${matches}`, () => {
      expect(resolveRouteRule(path)?.prefix, `which rule matched ${path}`).toBe(matches);
      for (const role of ALL_ROLES) {
        expect(isRouteAllowed(path, role), `${path} / ${role}`).toBe(allowed.includes(role));
      }
    });
  }

  it('advisor is allowed on /admin/schedule/** and /admin/showings/** (D6)', () => {
    expect(isRouteAllowed('/admin/schedule', 'advisor')).toBe(true);
    expect(isRouteAllowed('/admin/schedule/anything', 'advisor')).toBe(true);
    expect(isRouteAllowed('/admin/showings', 'advisor')).toBe(true);
    expect(isRouteAllowed('/admin/showings/abc', 'advisor')).toBe(true);
  });

  it('super_admin has explicit reach to Showings and Schedule, not just the catch-all', () => {
    expect(resolveRouteRule('/admin/showings')?.allowed).toContain('super_admin');
    expect(resolveRouteRule('/admin/schedule')?.allowed).toContain('super_admin');
  });

  it('the retired call-center and leads trees have no rule of their own', () => {
    for (const path of ['/admin/call-center', '/admin/leads', '/admin/reports/call-center']) {
      const prefix = resolveRouteRule(path)?.prefix;
      expect(['/admin', '/admin/reports'], `${path} → ${prefix}`).toContain(prefix);
    }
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
