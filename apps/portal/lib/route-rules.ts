/**
 * Portal route → allowed-roles table, and the pure function that applies it.
 *
 * Extracted from `src/middleware.ts` in Phase 2 of
 * docs/api/migration-to-rest-api.md so it can be tested. The plan's §2.8 exit
 * criteria ask for "all 30+ ROUTE_RULES verified per role — table-driven test,
 * one case per rule", and that is not possible while the table is a local
 * constant inside a module that imports `next-intl`, `next/server` and the auth
 * cookie helpers.
 *
 * The middleware imports from here, so there is still exactly one copy of the
 * table. Nothing in this file imports anything — which also preserves the
 * property the original comment cared about: the proxy bundle stays
 * dependency-free.
 *
 * Phase 2 of the migration changed how the caller's role is established, not which
 * roles may reach which routes. Phase 3.1 of the workflow rewrite
 * (docs/new/implementation_plan/stage-3.md) is what rewrote the table itself: one
 * route per concept (customers, requirements, inquiries, offers, follow-ups,
 * activity) and `intake_agent` in place of `call_center_agent`.
 *
 * This table is UX plus a coarse first gate, not the authorization. Every page
 * re-checks through the Stage 2 actions, which ask the permission matrix.
 */

// Roles allowed to sign in to the portal (pr.web-portal §0.1). Mirror of
// PORTAL_STAFF_ROLES in @Gezalink/api/types — kept as a literal so the proxy
// bundle stays dependency-free.
//
// `call_center_agent` is deliberately absent: the Stage 5.2 cutover renamed it to `intake_agent`.
export const PORTAL_ROLES = new Set([
  'super_admin',
  'city_admin',
  'city_finance',
  'intake_agent',
  'advisor',
  'subcity_admin',
]);

// The baseline every signed-in staff role gets (dashboard, notifications,
// settings, and any /admin/* route with no more specific rule).
export const ALL_STAFF = ['super_admin', 'city_admin', 'city_finance', 'intake_agent', 'advisor', 'subcity_admin'];

// Prefixes are matched against the LOCALE-STRIPPED path (e.g. `/admin/users`).
export type RouteRule = { prefix: string; allowed: string[] };

export const ROUTE_RULES: RouteRule[] = [
  // Also covers /admin/listings/[id]/close until S1.3 deletes the deal-close screen.
  { prefix: '/admin/listings',       allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/geography',      allowed: ['super_admin'] },
  { prefix: '/admin/system-config',  allowed: ['super_admin'] },
  // The tenant directory stays admin-only — it must precede the /admin/users rule
  // below, which also admits subcity_admin (first match wins). Every by-id action
  // re-checks the target via ensureTargetInScope() in packages/api/src/users.ts.
  { prefix: '/admin/users/tenants',  allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/users',          allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/audit',          allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/notifications',  allowed: ALL_STAFF },
  { prefix: '/admin/listing-reports', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin',                allowed: ALL_STAFF },
];

/**
 * Admin routes that v2 removes (`docs/nov_30/spec/removal-inventory.md` §2), hidden in S1.1 and deleted in S1.3.
 *
 * They have no entry in `ROUTE_RULES` on purpose: a removed route must not be *admitted* to anyone. The
 * middleware answers them with a 404 for every role, before the table is consulted, so a bookmark or an old
 * notification link behaves like any other unknown URL. Prefixes match on a path-segment boundary, so
 * `/admin/finance` removes `/admin/finance/commissions` but not a future `/admin/finance-x`.
 *
 * Not removed here: `/admin/listings` (becomes `moderation/listings`), `/admin/listing-reports`, `/admin/users`,
 * `/admin/geography`, `/admin/system-config` and `/admin/settings`, `/admin/audit`, `/admin/notifications`,
 * `/admin/unauthorized` and the dashboard.
 */
export const REMOVED_ADMIN_PREFIXES: readonly string[] = [
  '/admin/advisor',
  '/admin/intake',
  '/admin/customers',
  '/admin/requirements',
  '/admin/follow-ups',
  '/admin/schedule',
  '/admin/showings',
  '/admin/offers',
  '/admin/agreements',
  '/admin/agreement-codes',
  '/admin/transactions',
  '/admin/payouts',
  '/admin/commission',
  '/admin/finance',
  '/admin/lease-contracts',
  '/admin/reservation-conflicts',
  '/admin/lister-verification',
  '/admin/disputes',
  '/admin/legacy',
  '/admin/brokers',
  '/admin/reports',
  // Sidebar-only entries of the v1 workflow whose pages were already gone.
  '/admin/activity',
  '/admin/pending-deals',
];

/** Is `rest` (the locale-stripped path) a route v2 removes? */
export function isRemovedAdminRoute(rest: string): boolean {
  const path = rest.length > 1 && rest.endsWith('/') ? rest.slice(0, -1) : rest;
  return REMOVED_ADMIN_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * Is `role` allowed to reach `rest` (the locale-stripped path)?
 *
 * First matching prefix wins and no later rule is consulted — which is why the
 * table's order is load-bearing and why several rules carry a "must precede"
 * comment. `resolveRouteRule` is exported alongside so a test can assert WHICH
 * rule matched, not just the verdict: a path that is allowed by accident because a
 * broader rule matched first is exactly the bug this ordering is designed to
 * avoid.
 */
export function resolveRouteRule(rest: string): RouteRule | null {
  for (const rule of ROUTE_RULES) {
    if (rest.startsWith(rule.prefix)) return rule;
  }
  return null;
}

export function isRouteAllowed(rest: string, role: string): boolean {
  const rule = resolveRouteRule(rest);
  // No rule at all means the path is outside the admin tree; the middleware only
  // consults this table for /admin/*, where the final catch-all always matches.
  if (!rule) return true;
  return rule.allowed.includes(role);
}
