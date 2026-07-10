/**
 * Portal-domain role types.
 *
 * These mirror the `UserRole` enum values in schema.prisma AFTER the refactor.
 * They are defined here independently because the Prisma-generated client cannot
 * be regenerated in the current Node 18 environment (Next.js 16 requires Node ≥20).
 * Once the environment is upgraded to Node 20+ and `prisma generate` is run,
 * these can be replaced with: import { UserRole } from '@Gezalink/database'
 */
export type PortalRole =
  | 'tenant'
  | 'direct_owner'
  | 'local_broker'
  | 'subcity_admin'
  | 'city_finance'
  | 'call_center_agent'
  | 'city_admin'
  | 'super_admin';

export const PORTAL_ROLES: PortalRole[] = [
  'tenant',
  'direct_owner',
  'local_broker',
  'subcity_admin',
  'city_finance',
  'call_center_agent',
  'city_admin',
  'super_admin',
];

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
  'subcity_admin',
];

/** Mirrors the ConstructionStatus enum values from schema.prisma. */
export const CONSTRUCTION_STATUS_VALUES = ['off_plan', 'under_construction', 'ready_to_move'] as const;
export type ConstructionStatusValue = (typeof CONSTRUCTION_STATUS_VALUES)[number];

/** Mirrors the FurnishingStatus enum values from schema.prisma. */
export const FURNISHING_STATUS_VALUES = ['unfurnished', 'semi_furnished', 'fully_furnished'] as const;
export type FurnishingStatusValue = (typeof FURNISHING_STATUS_VALUES)[number];
