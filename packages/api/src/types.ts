/**
 * Portal-domain role types.
 *
 * The v2 roles (`profiles.role`): admin, moderator, finance and user. Defined in core-sdk so the Edge proxy and the
 * browser can share them. There is no owner role and no owner flag: any user may list.
 */
import { STAFF_ROLES, V2_ROLES, type StaffRole, type V2Role } from '@Gezalink/core-sdk/roles';

export type PortalRole = V2Role;

export const PORTAL_ROLES: readonly PortalRole[] = V2_ROLES;

/** What the admin "grant role" picker may submit: the three staff roles (a plain user is the default, not a grant). */
export type AdminRolePickerValue = StaffRole;

export const ADMIN_ROLES: readonly PortalRole[] = STAFF_ROLES;

/** Mirrors the ConstructionStatus enum values from schema.prisma. */
export const CONSTRUCTION_STATUS_VALUES = ['off_plan', 'under_construction', 'ready_to_move'] as const;
export type ConstructionStatusValue = (typeof CONSTRUCTION_STATUS_VALUES)[number];

