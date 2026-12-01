/**
 * Which staff must pass the emailed one-time code before a session exists
 * (P4.1, audit H2; re-keyed to the v2 roles in S1.6, spec `roles-and-permissions.md` §1).
 *
 * `admin`, `finance` and `moderator` are the three staff roles. Money, moderation and user administration sit
 * behind them, so a stolen password alone must never reach them. The check runs on the *mapped* role:
 * `profiles.role` is still the v1 enum until Stage 2, so `super_admin`, `city_finance` and `city_admin` are
 * mapped with `toV2Role()` (decision R8) and the rule holds before and after the enum migration. The v1
 * `REQUIRE_2FA` opt-in for the other staff roles is gone with those roles: `subcity_admin`, `intake_agent`
 * and `advisor` are plain users in v2 and never reach the console.
 *
 * Pure and dependency-free (the role mapping is a pure core-sdk file), so the login route, the session hook
 * and tests share one definition.
 */

import { STAFF_ROLES, toV2Role } from '@Gezalink/core-sdk/roles';

/** The v2 roles that may only get a session through the emailed-code step: all three staff roles. */
export const MANDATORY_2FA_ROLES: ReadonlySet<string> = new Set<string>(STAFF_ROLES);

/** Does a session for this role (a v1 or a v2 value) require the second factor? */
export function requiresSecondFactor(role: string | null | undefined): boolean {
  if (!role) return false;
  return MANDATORY_2FA_ROLES.has(toV2Role(role));
}

/**
 * The only Better Auth endpoint through which a session for a second-factor role
 * may be minted: the code step that `/api/auth/verify-2fa` drives. Password,
 * phone and Google sign-in are refused for these roles.
 */
export const SECOND_FACTOR_SESSION_PATH = '/sign-in/email-otp';
