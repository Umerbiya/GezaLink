/**
 * v2 roles and statuses (decision R8, spec `roles-and-permissions.md` §1).
 *
 * Since the S2.3 migration `profiles.role` and `profiles.status` ARE the v2 values, so there is no read-time mapping any
 * more (`toV2Role()` / `toV2Status()` were removed with it). What stays is validation: a value that did not come from the
 * database enum (a session cookie stamped before the migration, a query string, a test double) is parsed strictly, and
 * anything that is not exactly a v2 value is "no role" / "no status", never a guess. Callers fail closed on `null`.
 *
 * Pure, with no imports: the portal proxy (Edge), `packages/auth`, `packages/api` and the tests all share this one definition.
 */

/** The v2 `UserRole` (spec §1). */
export const V2_ROLES = ['admin', 'moderator', 'finance', 'user'] as const;
export type V2Role = (typeof V2_ROLES)[number];

/** The three staff roles. Staff cannot list or chat, and act on users' content only through the console. */
export const STAFF_ROLES = ['admin', 'moderator', 'finance'] as const satisfies readonly V2Role[];
export type StaffRole = (typeof STAFF_ROLES)[number];

/** `profiles.status` (spec §1). */
export const V2_STATUSES = ['active', 'suspended', 'deleted'] as const;
export type V2Status = (typeof V2_STATUSES)[number];

/** `profiles.account_type` (spec §1): lister presentation, never authority. */
export const ACCOUNT_TYPES = ['individual', 'agency'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** The role, or `null` for anything that is not exactly a v2 role (including every v1 value). */
export function parseRole(value: unknown): V2Role | null {
  return typeof value === 'string' && (V2_ROLES as readonly string[]).includes(value) ? (value as V2Role) : null;
}

/** The status, or `null` for anything that is not exactly a v2 status (including `blocked` and `revoked`). */
export function parseStatus(value: unknown): V2Status | null {
  return typeof value === 'string' && (V2_STATUSES as readonly string[]).includes(value) ? (value as V2Status) : null;
}

/** True for `admin`, `moderator` and `finance`. Accepts an unparsed value: a v1 or unknown role is not staff. */
export function isStaffRole(role: unknown): role is StaffRole {
  return typeof role === 'string' && (STAFF_ROLES as readonly string[]).includes(role);
}
