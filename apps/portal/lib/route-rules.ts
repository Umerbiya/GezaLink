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

// Roles that work with customers and their requirements, offers and activity.
// `city_finance` is deliberately outside: it sees deals, not the people behind them.
const CRM_ROLES = ['intake_agent', 'advisor', 'subcity_admin', 'city_admin', 'super_admin'];

// Prefixes are matched against the LOCALE-STRIPPED path (e.g. `/admin/users`).
export type RouteRule = { prefix: string; allowed: string[] };

export const ROUTE_RULES: RouteRule[] = [
  { prefix: '/admin/payouts',        allowed: ['super_admin', 'city_finance'] },
  // Also covers /admin/listings/[id]/close. Who may actually close is the
  // designated-closer cascade, checked server-side in closeListingDeal.
  { prefix: '/admin/listings',       allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/geography',      allowed: ['super_admin'] },
  // City Admins may propose commission overrides (§2.10); Super Admin reviews.
  // Must precede the super-admin-only /admin/commission rule (first match wins).
  { prefix: '/admin/commission/proposals', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/commission',     allowed: ['super_admin'] },
  { prefix: '/admin/agreement-codes', allowed: ['super_admin', 'city_admin'] },
  // Agreement capture (D10). The route admits every role that can hold a code or
  // finalize a deal; whether THIS actor is the capturer, or the designated closer
  // for the owner signature and photo, is checked server-side. super_admin reads.
  { prefix: '/admin/agreements',     allowed: ['super_admin', 'city_admin', 'subcity_admin', 'advisor'] },
  { prefix: '/admin/reservation-conflicts', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/system-config',  allowed: ['super_admin'] },
  // The tenant directory stays admin-only — it must precede the /admin/users rule
  // below, which now also admits subcity_admin (first match wins).
  { prefix: '/admin/users/tenants',  allowed: ['super_admin', 'city_admin'] },
  // SubCity Admins provision and discipline advisors in their own sub-city
  // (docs/advisor-role-implementation-plan.md §7.2). Advisor management is folded
  // into the shared staff screen rather than a dedicated route, so the grant has
  // to cover /admin/users/administrative AND the /admin/users/{profileId} detail
  // page. It is deliberately NOT a blanket grant: the tenant directory is carved
  // out above, and every by-id action re-checks the target via
  // ensureTargetInScope() in packages/api/src/users.ts — a subcity_admin only
  // ever reads or writes advisors in their own sub-city.
  { prefix: '/admin/users',          allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/audit',          allowed: ['super_admin', 'city_admin'] },
  // Reports. The two workflow reports must precede the generic /admin/reports rule
  // — first match wins. The intake report admits `intake_agent` for their OWN
  // numbers only; that self-scoping is enforced in the report action, not here.
  { prefix: '/admin/reports/requirements', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/reports/intake', allowed: ['super_admin', 'city_admin', 'intake_agent'] },
  { prefix: '/admin/reports',        allowed: ['super_admin', 'city_admin', 'city_finance'] },
  { prefix: '/admin/notifications',  allowed: ALL_STAFF },
  { prefix: '/admin/disputes',       allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/listing-reports', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  // City-Finance-only actions — must precede the generic /admin/finance rule.
  { prefix: '/admin/finance/verifications',   allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance/adjustments',     allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance/reconciliation',  allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance',        allowed: ['super_admin', 'city_admin', 'city_finance', 'subcity_admin'] },
  // Contract management. This used to fall through to the catch-all, which let
  // every staff role reach it server-side (docs/crm/04 §1).
  { prefix: '/admin/lease-contracts', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },

  // ── Workflow surface (Stage 3) ────────────────────────────────────────────
  // Intake. Working hours / SLA minutes are team-level settings, so they are
  // super_admin only inside an otherwise intake-accessible tree — the narrower
  // rule must come first.
  { prefix: '/admin/intake/settings', allowed: ['super_admin'] },
  { prefix: '/admin/intake',         allowed: ['intake_agent', 'super_admin'] },
  { prefix: '/admin/customers',      allowed: CRM_ROLES },
  { prefix: '/admin/requirements',   allowed: CRM_ROLES },
  { prefix: '/admin/offers',         allowed: CRM_ROLES },
  { prefix: '/admin/activity',       allowed: CRM_ROLES },
  // A personal worklist: admins have no follow-ups of their own, they read the
  // team's activity instead.
  { prefix: '/admin/follow-ups',     allowed: ['intake_agent', 'advisor', 'super_admin'] },
  // Property-side chase queue (moved out of call-center). An advisor sees only
  // their own tasks — row scoping is server-side.
  { prefix: '/admin/lister-verification', allowed: ['intake_agent', 'advisor', 'super_admin'] },
  // Showing oversight, and the field calendar. An advisor can be a showing's
  // executor (D6), so both are theirs — their OWN calendar only; oversight of
  // others is `canOversee`. Executor actions are gated on `actor = executor`
  // server-side, never on this table.
  { prefix: '/admin/showings',       allowed: ['super_admin', 'city_admin', 'subcity_admin', 'advisor'] },
  { prefix: '/admin/schedule',       allowed: ['super_admin', 'city_admin', 'subcity_admin', 'advisor'] },
  // The advisor workspace, including /deals and /reports. City/SubCity Admins are
  // admitted READ-ONLY — they provision and discipline the advisors in their own
  // scope; every write action inside this tree keeps its own narrower gate.
  { prefix: '/admin/advisor',        allowed: ['super_admin', 'advisor', 'city_admin', 'subcity_admin'] },
  // Landing page for old notification deep links and bookmarks
  // (/admin/leads/:id, /admin/call-center/...). It resolves the legacy id and
  // redirects; the destination enforces its own access.
  { prefix: '/admin/legacy',         allowed: ALL_STAFF },
  { prefix: '/admin',                allowed: ALL_STAFF },
];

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
