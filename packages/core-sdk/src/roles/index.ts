/**
 * v2 roles and the read-time mapping from the v1 enum (decision R8, S1.6).
 *
 * `profiles.role` is still the v1 `UserRole` enum until the Stage 2 migration, so every reader maps it
 * here instead of trusting the column. The mapping is the one in R8: `super_admin` → admin,
 * `city_admin` → moderator, `city_finance` → finance, everything else (including the v1 roles that
 * lose staff access, `subcity_admin`, `intake_agent` and `advisor`) → user. A v2 value passes
 * through unchanged, so the same call keeps working after the enum is migrated, and an unknown or
 * missing value is a plain user: least privilege.
 *
 * Pure, with no imports: the portal proxy (Edge), `packages/auth`, `packages/api` and the tests all
 * share this one definition.
 */

/** The v2 `UserRole` (spec `roles-and-permissions.md` §1). */
export const V2_ROLES = ['admin', 'moderator', 'finance', 'user'] as const;
export type V2Role = (typeof V2_ROLES)[number];

/** The three staff roles. Staff cannot list or chat, and act on users' content only through the console. */
export const STAFF_ROLES = ['admin', 'moderator', 'finance'] as const satisfies readonly V2Role[];
export type StaffRole = (typeof STAFF_ROLES)[number];

const V1_TO_V2: Readonly<Record<string, V2Role>> = {
  super_admin: 'admin',
  city_admin: 'moderator',
  city_finance: 'finance',
  // Former staff roles with no v2 equivalent, and the marketplace roles: all plain users.
  subcity_admin: 'user',
  intake_agent: 'user',
  advisor: 'user',
  local_broker: 'user',
  tenant: 'user',
};

/** The v1 enum values that map to a staff role, i.e. the only v1 values that may sign in to the console. */
export const V1_STAFF_ROLES = ['super_admin', 'city_admin', 'city_finance'] as const;

export function toV2Role(role: string | null | undefined): V2Role {
  if (!role) return 'user';
  if ((V2_ROLES as readonly string[]).includes(role)) return role as V2Role;
  return V1_TO_V2[role] ?? 'user';
}

export function isStaffRole(role: V2Role): role is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(role);
}

/** `profiles.status` (spec §1). Replaces `assignment_status` in Stage 2. */
export const V2_STATUSES = ['active', 'suspended', 'deleted'] as const;
export type V2Status = (typeof V2_STATUSES)[number];

/**
 * Map the v1 `assignment_status` (and the soft-delete stamp) to a v2 status.
 *
 * - `blocked` was "read-only, no new work", which is what `suspended` means.
 * - `revoked` was a hard block on everything, reads included. There is no v2 value for it, so it maps to
 *   `deleted`, which denies everything too: the stricter reading, never a quiet widening to read access.
 * - A v2 value passes through. Anything unknown is `suspended`: fail-closed on writes, not an outage.
 */
export function toV2Status(
  assignmentStatus: string | null | undefined,
  deletedAt?: Date | string | null,
): V2Status {
  if (deletedAt) return 'deleted';
  switch (assignmentStatus) {
    case undefined:
    case null:
    case 'active':
      return 'active';
    case 'suspended':
    case 'blocked':
      return 'suspended';
    case 'deleted':
    case 'revoked':
      return 'deleted';
    default:
      return 'suspended';
  }
}
