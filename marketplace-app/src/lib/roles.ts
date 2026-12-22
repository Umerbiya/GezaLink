/**
 * The v2 platform roles (`profiles.role`): the staff roles `admin`, `moderator` and `finance`, and `user`. A staff account cannot list, chat or
 * buy (separation of duties, `docs/architecture/marketplace.md`), so the app hides the listing affordance from it. Anything else, including a
 * role that has not resolved yet, is treated as a member: the server still refuses a staff write, so this only decides what is drawn.
 */
const STAFF_ROLES: readonly string[] = ['admin', 'moderator', 'finance'];

export const isStaffRole = (role: string | null | undefined): boolean => role != null && STAFF_ROLES.includes(role);
