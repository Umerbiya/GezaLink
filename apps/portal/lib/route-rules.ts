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
 * The rules themselves are UNCHANGED by Phase 2. Phase 2 changed how the caller's
 * role is established, not which roles may reach which routes.
 */

// Roles allowed to sign in to the portal (pr.web-portal §0.1). Mirror of
// PORTAL_STAFF_ROLES in @Gezalink/api/types — kept as a literal so the proxy
// bundle stays dependency-free.
export const PORTAL_ROLES = new Set([
  'super_admin',
  'city_admin',
  'city_finance',
  'call_center_agent',
  'advisor',
  'subcity_admin',
]);

// The baseline every signed-in staff role gets (dashboard, notifications,
// settings, and any /admin/* route with no more specific rule). `advisor` sits
// here at the same tier as call_center_agent: their one dedicated surface is
// /admin/call-center/offers below, and everything else they can reach is gated
// at the action layer, which denies by role.
export const ALL_STAFF = ['super_admin', 'city_admin', 'city_finance', 'call_center_agent', 'advisor', 'subcity_admin'];

// Prefixes are matched against the LOCALE-STRIPPED path (e.g. `/admin/users`).
export type RouteRule = { prefix: string; allowed: string[] };

export const ROUTE_RULES: RouteRule[] = [
  { prefix: '/admin/payouts',        allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/listings',       allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/geography',      allowed: ['super_admin'] },
  // City Admins may propose commission overrides (§2.10); Super Admin reviews.
  // Must precede the super-admin-only /admin/commission rule (first match wins).
  { prefix: '/admin/commission/proposals', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/commission',     allowed: ['super_admin'] },
  { prefix: '/admin/agreement-codes', allowed: ['super_admin', 'city_admin'] },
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
  // Phase 7 (call center) — agents get their OWN self-scoped numbers
  // (getCallCenterReport), never the team comparison. Must precede the
  // generic /admin/reports rule below — first match wins. Self-scoping
  // itself is enforced in getCallCenterReport, not here.
  { prefix: '/admin/reports/call-center', allowed: ['super_admin', 'city_admin', 'city_finance', 'call_center_agent'] },
  { prefix: '/admin/reports',        allowed: ['super_admin', 'city_admin', 'city_finance'] },
  { prefix: '/admin/notifications',  allowed: ALL_STAFF },
  { prefix: '/admin/disputes',       allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/listing-reports', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  // City-Finance-only actions — must precede the generic /admin/finance rule.
  { prefix: '/admin/finance/verifications',   allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance/adjustments',     allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance/reconciliation',  allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance',        allowed: ['super_admin', 'city_admin', 'city_finance', 'subcity_admin'] },
  // The advisor offer queue is the one call-center surface that is NOT
  // call-center intake work: advisors own it, and City/SubCity Admins read it to
  // oversee the advisors they provision and discipline (advisor-role plan §5).
  // Must precede the generic /admin/call-center rule — first match wins — so the
  // rest of that tree (pending attempts, ghost queue, lister verification) stays
  // agents-only. Write actions inside the page are separately gated to the
  // assigned advisor in packages/api/src/offers.ts.
  { prefix: '/admin/call-center/offers', allowed: ['super_admin', 'call_center_agent', 'advisor', 'city_admin', 'subcity_admin'] },
  // The customer directory + 360 view — one customer's cases ACROSS listings, and
  // (Phase 1 of docs/callcenter/sep_25_implementationplan.md §3.1) the lookup that
  // finds them in the first place. Like the offer queue above it must precede the
  // generic /admin/call-center rule so the rest of that tree stays agents-only,
  // and it admits `advisor` because the advisor owns the customer relationship
  // these screens are about. City/SubCity admins are deliberately excluded: they
  // carry customer contact details and their oversight need is already served by
  // /admin/leads. Row-level city scoping for agents is enforced in
  // getCustomerCaseSummary and searchCustomers, not here — and taking a find-me
  // brief from the directory is separately gated to call-center roles inside
  // createFindMeBrief, so an advisor reads it but files nothing.
  { prefix: '/admin/call-center/customers', allowed: ['super_admin', 'call_center_agent', 'advisor'] },
  // Interaction history (Phase 6 of docs/callcenter/sep_25_implementationplan.md
  // §5 Phase 6). Same admission as /customers and for the same reason — an
  // advisor reads their own case history here too — so it must precede the
  // generic /admin/call-center rule below. /admin/call-center/tasks is
  // deliberately NOT listed here: it is agent-and-super_admin only, which is
  // exactly what the generic rule already grants (§8.2 0.6 of the plan).
  { prefix: '/admin/call-center/interactions', allowed: ['super_admin', 'call_center_agent', 'advisor'] },
  // Phase 7 (call center) — team-level working hours, super_admin only
  // (§8.2 0.6: "an agent editing the team's SLA-adjacent settings is not the
  // intent"). Must precede the generic /admin/call-center rule below.
  { prefix: '/admin/call-center/settings', allowed: ['super_admin'] },
  { prefix: '/admin/call-center',    allowed: ['super_admin', 'call_center_agent'] },
  // An advisor can be a showing's executor (Phase 2.6, D6), so the field calendar
  // is theirs too — their OWN calendar only; oversight of others is `canOversee`.
  { prefix: '/admin/schedule',       allowed: ['super_admin', 'city_admin', 'subcity_admin', 'advisor'] },
  // The advisor workspace (docs/advisor/sep_25_implementationplan.md §1). Mounted
  // under /admin rather than a top-level /advisor tree so the existing admin
  // shell, blocked-user banner, and RBAC pass all keep working for one more
  // role. City/SubCity Admins are admitted READ-ONLY — they provision and
  // discipline the advisors in their own scope, mirroring the oversight posture
  // ADVISOR_QUEUE_ROLES already gives them in getAdvisorOfferQueue — never a
  // write; every write action inside this tree keeps its own narrower gate.
  { prefix: '/admin/advisor',        allowed: ['super_admin', 'advisor', 'city_admin', 'subcity_admin'] },
  // Explicit rules for two routes that used to rely on the generic /admin
  // catch-all below being broader than intended (e.g. city_finance could
  // reach both server-side despite never getting a sidebar link to either).
  // Mirrors the roles actually shown in Sidebar.tsx for each.
  { prefix: '/admin/leads',          allowed: ['super_admin', 'city_admin', 'subcity_admin', 'call_center_agent'] },
  // Showing management (dispatch/OTP/complete/cancel/bypass) is not
  // call-center's job — confirmed out of scope by product; call_center_agent
  // still books a showing during lead qualification through the separate
  // scheduling.ts mechanism, untouched by this rule.
  { prefix: '/admin/showings',       allowed: ['super_admin', 'city_admin', 'subcity_admin', 'advisor'] },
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
