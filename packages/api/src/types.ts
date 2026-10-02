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
 * so this union stays assignable to the real `UserRole`. The admin "create
 * user" role picker still offers "Property Owner" as a convenience that
 * resolves to `tenant` + `is_owner: true` before anything is written
 * (`users.ts`'s `effectiveRole`/`effectiveIsOwner`) — that picker's input type
 * is `AdminRolePickerValue` below, not this one.
 */
export type PortalRole =
  | 'tenant'
  | 'local_broker'
  | 'subcity_admin'
  | 'city_finance'
  | 'call_center_agent'
  | 'advisor'
  | 'city_admin'
  | 'super_admin';

export const PORTAL_ROLES: PortalRole[] = [
  'tenant',
  'local_broker',
  'subcity_admin',
  'city_finance',
  'call_center_agent',
  'advisor',
  'city_admin',
  'super_admin',
];

/**
 * What the admin "create/change role" picker may submit — `PortalRole` plus
 * the retired `direct_owner` convenience value, which never reaches the
 * database (see `PortalRole`'s header). Kept separate so every value that
 * actually gets persisted stays typed as the strict `PortalRole`.
 */
export type AdminRolePickerValue = PortalRole | 'direct_owner';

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
  'call_center_agent',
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
