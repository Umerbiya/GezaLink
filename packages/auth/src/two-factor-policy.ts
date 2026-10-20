/**
 * Which staff must pass the emailed one-time code before a session exists
 * (P4.1, audit H2).
 *
 * Money and user administration sit behind these three roles, so a stolen
 * password alone must never reach them, whatever `REQUIRE_2FA` says. The flag
 * stays as the opt-in for every other staff role.
 *
 * Pure and dependency-free so the login route, the session hook and tests share
 * one definition.
 */

export const MANDATORY_2FA_ROLES: ReadonlySet<string> = new Set([
  'super_admin',
  'city_admin',
  'city_finance',
]);

/** Roles admitted to the portal (kept equal to `PORTAL_STAFF_ROLES` in packages/api). */
const STAFF_ROLES: ReadonlySet<string> = new Set([
  'super_admin',
  'city_admin',
  'city_finance',
  'intake_agent',
  'advisor',
  'subcity_admin',
]);

export function requiresSecondFactor(
  role: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!role) return false;
  if (MANDATORY_2FA_ROLES.has(role)) return true;
  return env.REQUIRE_2FA === 'true' && STAFF_ROLES.has(role);
}

/**
 * The only Better Auth endpoint through which a session for a second-factor role
 * may be minted: the code step that `/api/auth/verify-2fa` drives. Password,
 * phone and Google sign-in are refused for these roles.
 */
export const SECOND_FACTOR_SESSION_PATH = '/sign-in/email-otp';
