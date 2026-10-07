/**
 * Portal-domain role types.
 *
 * These mirror the `UserRole` enum values in schema.prisma AFTER the refactor.
 * They are defined here independently because the Prisma-generated client cannot
 * be regenerated in the current Node 18 environment (Next.js 16 requires Node ≥20).
 * Once the environment is upgraded to Node 20+ and `prisma generate` is run,
 * these can be replaced with: import { UserRole } from '@Gezalink/database'
 *
 * `direct_owner` was dropped from the Postgres enum itself in Phase 12 §15.3
 * (docs/api/migration-to-rest-api.md) — zero live rows ever used it, every
 * write site already normalized it to `tenant` + `is_owner`. Removed here too
 * so this union stays assignable to the real `UserRole`. A "Property owner" is
 * created as `tenant` plus `CreateUserInput.is_owner`; the role picker no longer
 * offers it as a role of its own.
 */
export type PortalRole =
  | 'tenant'
  | 'local_broker'
  | 'subcity_admin'
  | 'city_finance'
  | 'intake_agent'
  | 'advisor'
  | 'city_admin'
  | 'super_admin';

export const PORTAL_ROLES: PortalRole[] = [
  'tenant',
  'local_broker',
  'subcity_admin',
  'city_finance',
  'intake_agent',
  'advisor',
  'city_admin',
  'super_admin',
];

/**
 * What the admin "create/change role" picker may submit. This used to add a
 * `direct_owner` convenience value; ownership is now the separate `is_owner`
 * flag, so it is the same set as `PortalRole`. The alias stays so call sites
 * keep naming what the value is for.
 */
export type AdminRolePickerValue = PortalRole;

export const ADMIN_ROLES: PortalRole[] = [
  'subcity_admin',
  'city_admin',
  'super_admin',
];

/**
 * Roles permitted to sign in to the web portal (pr.web-portal §0.1). This is the
 * single source of truth for portal admission — used by the middleware gate and
 * the (portal) layout guard. Distinct from PORTAL_ROLES above (which enumerates
 * every app role, including tenants/owners who only use the public/mobile apps).
 */
export const PORTAL_STAFF_ROLES: PortalRole[] = [
  'super_admin',
  'city_admin',
  'city_finance',
  // `intake_agent` replaced `call_center_agent` (Stage 5.2 renamed the rows). Kept
  // identical to PORTAL_ROLES in apps/portal/lib/route-rules.ts: a role admitted
  // here but not there would pass sign-in and then be bounced by the proxy.
  'intake_agent',
  // Advisors work their offer queue in the portal (the §4 resolver cutover is
  // what starts routing offers to them), so they need portal admission — the
  // surface they actually reach is narrowed by ROUTE_RULES in the proxy and by
  // the per-action role gates, not here.
  'advisor',
  'subcity_admin',
];

/** Mirrors the ConstructionStatus enum values from schema.prisma. */
export const CONSTRUCTION_STATUS_VALUES = ['off_plan', 'under_construction', 'ready_to_move'] as const;
export type ConstructionStatusValue = (typeof CONSTRUCTION_STATUS_VALUES)[number];

// Which LocalBrokerProfile.tier a given broker-facing ListingSource requires.
// Lives here (not listings.ts) because that file is 'use server' — every
// export from a 'use server' file must be an async function, and this is a
// plain object shared by both server-side validation and the portal form's
// broker-tier filtering.
export const BROKER_TIER_BY_SOURCE: Record<string, string> = {
  standard_broker_sourced: 'standard',
  verified_broker_sourced: 'verified',
  premium_broker_sourced: 'premium',
};
