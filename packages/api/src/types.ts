/**
 * Portal-domain role types.
 *
 * These mirror the `UserRole` enum values in schema.prisma AFTER the refactor.
 * They are defined here independently because the Prisma-generated client cannot
 * be regenerated in the current Node 18 environment (Next.js 16 requires Node ≥20).
 * Once the environment is upgraded to Node 20+ and `prisma generate` is run,
 * these can be replaced with: import { UserRole } from '@kiraylink/database'
 */
export type PortalRole =
  | 'tenant'
  | 'direct_owner'
  | 'local_broker'
  | 'subcity_admin'
  | 'city_admin'
  | 'super_admin';

export const PORTAL_ROLES: PortalRole[] = [
  'tenant',
  'direct_owner',
  'local_broker',
  'subcity_admin',
  'city_admin',
  'super_admin',
];

export const ADMIN_ROLES: PortalRole[] = [
  'subcity_admin',
  'city_admin',
  'super_admin',
];
