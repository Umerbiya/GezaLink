/**
 * Portal route → allowed-roles table, and the pure function that applies it: the v2 admin route rules
 * (`docs/nov_30/spec/roles-and-permissions.md` §4, S1.6).
 *
 * Extracted from `src/middleware.ts` in Phase 2 of docs/api/migration-to-rest-api.md so it can be tested.
 * The middleware imports from here, so there is still exactly one copy of the table.
 *
 * The table is written in v2 roles (`admin`, `moderator`, `finance`). `profiles.role` holds them since the S2.3
 * migration and the session claims the middleware reads carry them, so a role is used as it is: a value that
 * is not exactly a staff role (including a v1 value in a session stamped before the migration) reaches nothing
 * under `/admin`. The only import (`@Gezalink/core-sdk/roles`) is a pure, dependency-free file, so the proxy
 * bundle stays small.
 *
 * Some spec §4 routes do not exist yet (`locations`: S6.2 did not build it; `staff` and `users` were built in S6.2; `flags` and `settings` were built in S6.1; the Billing routes
 * `payments`, `orders`, `invoices`, `revenue`, `catalog`, `plans`, `bank-accounts` were built in Stage 4). They are
 * in the table now so a page added later is gated from its first commit rather than falling to the catch-all.
 * The v1 routes that stand in for a spec route carry the spec route's rule (`/admin/listings` is
 * `moderation/listings`, `/admin/geography` is `locations`; `/admin/system-config` is the v1 name of `settings` and only redirects to it).
 *
 * This table is UX plus a coarse first gate, not the authorization. Every page re-checks through the
 * actions, which ask the permission matrix (`docs/architecture/permission-matrix.md`).
 */

import { STAFF_ROLES, isStaffRole, type StaffRole } from '@Gezalink/core-sdk/roles';

/** The roles admitted to the console: the three v2 staff roles. */
export const PORTAL_ROLES: ReadonlySet<string> = new Set<string>(STAFF_ROLES);

/** The baseline every signed-in staff role gets (dashboard, notifications, and any `/admin/*` route with no more specific rule). */
export const ALL_STAFF: StaffRole[] = [...STAFF_ROLES];

/**
 * May this role sign in to the console at all? Only the three v2 staff roles (R8).
 */
export function isPortalRole(role: string | null | undefined): boolean {
  return isStaffRole(role);
}

// Prefixes are matched against the LOCALE-STRIPPED path (e.g. `/admin/users`), on a path-segment boundary.
export type RouteRule = {
  prefix: string;
  /** Roles with full access to the route. */
  allowed: StaffRole[];
  /** Roles admitted read-only: they reach the page, and the matrix refuses the write keys. */
  readOnly?: StaffRole[];
};

const ADMIN: StaffRole[] = ['admin'];
const MODERATION: StaffRole[] = ['admin', 'moderator'];
const MONEY: StaffRole[] = ['admin', 'finance'];
const FINANCE_READS: StaffRole[] = ['finance'];

export const ROUTE_RULES: RouteRule[] = [
  // Every staff member keeps their own account page (password, profile) although `/admin/settings` is Admin
  // only. It must precede `/admin/settings`. v2 moves it out of settings (Stage 6).
  { prefix: '/admin/settings/account',            allowed: ALL_STAFF },
  // v1 `listings` and `listing-reports` are the v2 moderation queues.
  { prefix: '/admin/listings',                    allowed: MODERATION },
  { prefix: '/admin/listing-reports',             allowed: MODERATION },
  { prefix: '/admin/moderation/listings',         allowed: MODERATION },
  { prefix: '/admin/moderation/reports',          allowed: MODERATION },
  { prefix: '/admin/verifications',               allowed: MODERATION },
  // Moderators suspend (`user.suspend`); finance reads. The matrix decides what each may do on the page.
  { prefix: '/admin/users',                       allowed: MODERATION, readOnly: FINANCE_READS },
  { prefix: '/admin/payments',                    allowed: MONEY },
  { prefix: '/admin/orders',                      allowed: MONEY },
  { prefix: '/admin/invoices',                    allowed: MONEY },
  { prefix: '/admin/revenue',                     allowed: MONEY },
  { prefix: '/admin/catalog',                     allowed: ADMIN, readOnly: FINANCE_READS },
  { prefix: '/admin/plans',                       allowed: ADMIN, readOnly: FINANCE_READS },
  { prefix: '/admin/bank-accounts',               allowed: ADMIN, readOnly: FINANCE_READS },
  // Admin only. v1 `geography` is `locations`, v1 `system-config` is `settings`.
  { prefix: '/admin/staff',                       allowed: ADMIN },
  // The agent inventory import (flag `v2_imports`, OFF). Admin only, as the matrix key `import.manage` is.
  { prefix: '/admin/imports',                     allowed: ADMIN },
  { prefix: '/admin/locations',                   allowed: ADMIN },
  { prefix: '/admin/geography',                   allowed: ADMIN },
  { prefix: '/admin/settings',                    allowed: ADMIN },
  { prefix: '/admin/system-config',               allowed: ADMIN },
  { prefix: '/admin/flags',                       allowed: ADMIN },
  { prefix: '/admin/audit',                       allowed: ADMIN },
  // dec-13 R4.1: the parked background jobs (`/admin/system/jobs`). Admin only: Replay and Discard act on the whole platform's queue.
  { prefix: '/admin/system',                      allowed: ADMIN },
  // dec-13 R6.3: the notification template editor. Admin only, and it must precede the log below, which every staff role may read.
  { prefix: '/admin/notifications/templates',     allowed: ADMIN },
  { prefix: '/admin/notifications',               allowed: ALL_STAFF },
  { prefix: '/admin',                             allowed: ALL_STAFF },
];

/**
 * Admin routes that v2 removes (`docs/nov_30/spec/removal-inventory.md` §2): hidden in S1.1, pages deleted in S1.3.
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
  // The v1 boost packages, boost requests and payment accounts: their tables went to archive_v1 in S2.2. Stage 4 builds
  // `/admin/catalog`, `/admin/plans`, `/admin/bank-accounts` and `/admin/payments`.
  '/admin/listings/boost-requests',
  '/admin/system-config/boost-packages',
  '/admin/system-config/payment-accounts',
  // Sidebar-only entries of the v1 workflow whose pages were already gone.
  '/admin/activity',
  '/admin/pending-deals',
];

/** Is `rest` (the locale-stripped path) a route v2 removes? */
export function isRemovedAdminRoute(rest: string): boolean {
  const path = rest.length > 1 && rest.endsWith('/') ? rest.slice(0, -1) : rest;
  return REMOVED_ADMIN_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

const matches = (rest: string, prefix: string): boolean => rest === prefix || rest.startsWith(`${prefix}/`);

/**
 * The rule that decides `rest` (the locale-stripped path).
 *
 * First matching prefix wins and no later rule is consulted, which is why the table's order is load-bearing
 * and why several rules carry a "must precede" comment. Exported so a test can assert WHICH rule matched,
 * not just the verdict: a path that is allowed by accident because a broader rule matched first is exactly
 * the bug this ordering is designed to avoid.
 */
export function resolveRouteRule(rest: string): RouteRule | null {
  const path = rest.length > 1 && rest.endsWith('/') ? rest.slice(0, -1) : rest;
  for (const rule of ROUTE_RULES) {
    if (matches(path, rule.prefix)) return rule;
  }
  return null;
}

export type RouteAccess = 'full' | 'read' | 'none';

/** What `role` may do on `rest`: `full`, `read` (admitted read-only) or `none`. */
export function routeAccess(rest: string, role: string | null | undefined): RouteAccess {
  const rule = resolveRouteRule(rest);
  // No rule at all means the path is outside the admin tree; the middleware only consults this table for
  // /admin/*, where the final catch-all always matches.
  if (!rule) return 'full';
  if (!isStaffRole(role)) return 'none';
  if (rule.allowed.includes(role)) return 'full';
  if (rule.readOnly?.includes(role)) return 'read';
  return 'none';
}

/** Is `role` admitted to `rest`, fully or read-only? */
export function isRouteAllowed(rest: string, role: string | null | undefined): boolean {
  return routeAccess(rest, role) !== 'none';
}
