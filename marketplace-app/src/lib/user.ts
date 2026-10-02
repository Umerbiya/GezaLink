/**
 * Profile helpers derived from the Better Auth session user (Phase 8 — replaces
 * the Supabase `User`/`user_metadata` shape). Better Auth's core user model
 * carries `name`/`email`/`image` as first-class columns, and the `phoneNumber`
 * plugin (`packages/auth/src/index.ts`) adds `phoneNumber`/`phoneNumberVerified`
 * — there is no `user_metadata` blob to read from, so `getFullName` reads
 * `name` directly instead of `user_metadata.full_name ?? user_metadata.name`.
 */

/** The subset of Better Auth's session user this app reads. Kept loose (not
 * imported from `better-auth`'s inferred client types) so this file has no
 * dependency on `@/lib/auth-client`'s plugin configuration. */
export interface AuthUser {
  id: string;
  name?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  image?: string | null;
}

/** The signed-in user's full name, or `''` if none has been captured yet. */
export function getFullName(user: AuthUser | null | undefined): string {
  if (!user) return '';
  return (user.name ?? '').trim();
}

/** First token of the full name; falls back to phone/email local-part, else "there". */
export function getFirstName(user: AuthUser | null | undefined): string {
  const full = getFullName(user);
  if (full) return full.split(/\s+/)[0];
  if (user?.email) return user.email.split('@')[0];
  return 'there';
}

/** Phone in `+2519…` form for prefilling forms, or `''` when signed in by email. */
export function getPhone(user: AuthUser | null | undefined): string {
  if (!user?.phoneNumber) return '';
  return user.phoneNumber.startsWith('+') ? user.phoneNumber : `+${user.phoneNumber}`;
}

/**
 * Server-side `phone.gezalink.invalid` synthetic addresses (minted by
 * `phoneTempEmail()` in `packages/auth/src/identity.ts` for phone-only accounts
 * that have no real email) must never reach the UI — mirrored here byte-for-byte
 * since this app cannot import `@Gezalink/auth` (not a pnpm workspace member).
 */
const SYNTHETIC_EMAIL_DOMAIN = '@phone.gezalink.invalid';

/** The user's real email, or `''` for a phone-only account (never the synthetic address). */
export function getEmail(user: AuthUser | null | undefined): string {
  const email = user?.email ?? '';
  return email.toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN) ? '' : email;
}
