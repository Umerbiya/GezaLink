/**
 * Client-safe auth helpers (NO 'use server') — pure functions shared by the
 * server actions in `auth.ts` and the client-side auth modal. Must not import
 * server-only modules (prisma, next/headers) so it can be bundled for the browser.
 */

export type AuthIdentifier =
  | { kind: 'email'; email: string }
  | { kind: 'phone'; phone: string };

export type ResetChannel = 'phone' | 'email';

export const MIN_PASSWORD_LENGTH = 8;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(raw: string): boolean {
  return EMAIL_RE.test(raw.trim());
}

/**
 * Normalise Ethiopian phone input to E.164 (`+2519XXXXXXXX` / `+2517XXXXXXXX`).
 * Accepts `09…`, `9…`, `2519…`, `+2519…` with spaces/dashes. Returns null if it
 * cannot be coerced into a plausible E.164 number.
 */
export function normalizePhone(raw: string): string | null {
  let v = raw.trim().replace(/[\s\-().]/g, '');
  if (!v) return null;

  if (v.startsWith('+')) {
    return /^\+\d{8,15}$/.test(v) ? v : null;
  }
  if (v.startsWith('00')) v = v.slice(2); // international 00 prefix → drop
  if (v.startsWith('251')) return `+${v}`;
  if (v.startsWith('0')) return `+251${v.slice(1)}`; // 09… / 07… local
  if (/^[79]\d{8}$/.test(v)) return `+251${v}`; // bare 9/7 + 8 digits
  return /^\d{8,15}$/.test(v) ? `+${v}` : null;
}

/** Classify a login identifier as email or phone (normalising each). */
export function detectIdentifier(raw: string): AuthIdentifier | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.includes('@')) {
    return isValidEmail(v) ? { kind: 'email', email: v.toLowerCase() } : null;
  }
  const phone = normalizePhone(v);
  return phone ? { kind: 'phone', phone } : null;
}

/**
 * Stable machine codes for every auth failure the modal can show. The server
 * returns the code alongside the English message so the client can render the
 * user's own locale (`auth.errors.<code>` in the portal message catalogs) —
 * translating a server-formatted English sentence is not possible (Phase 7).
 */
export type AuthErrorCode =
  | 'invalid_credentials'
  | 'account_exists'
  | 'invalid_code'
  | 'rate_limited'
  | 'weak_password'
  | 'maybe_sent'
  | 'invalid_identifier'
  | 'invalid_phone'
  | 'invalid_email'
  | 'invalid_name'
  | 'identity_taken'
  | 'unauthorized'
  // Client-side only: the two password fields differ.
  | 'password_mismatch'
  // Client-side fallback when an OTP request fails without a server code.
  | 'send_failed'
  | 'generic';

/** English copy for each code — the fallback when a locale has no string. */
export const AUTH_ERROR_MESSAGES: Record<AuthErrorCode, string> = {
  invalid_credentials: 'Incorrect credentials. Check your details and try again.',
  account_exists: 'An account with these details already exists. Try signing in instead.',
  invalid_code: 'That code is invalid or has expired. Request a new one.',
  rate_limited: 'Too many attempts. Please try again later.',
  weak_password: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
  // Anti-enumeration: never confirm an account does/doesn't exist.
  maybe_sent: 'If that account exists, we’ve sent a code.',
  invalid_identifier: 'Enter your email or phone and password.',
  invalid_phone: 'Enter a valid phone number.',
  invalid_email: 'Enter a valid email address.',
  invalid_name: 'Enter your name.',
  identity_taken: 'That email or phone is already in use.',
  unauthorized: 'Your session has expired. Please sign in again.',
  password_mismatch: 'The two passwords do not match.',
  send_failed: 'Could not send the code.',
  generic: 'Something went wrong. Please try again.',
};

export function authMessage(code: AuthErrorCode): string {
  return AUTH_ERROR_MESSAGES[code];
}

/** Password policy as a code (server + client share one rule). */
export function passwordErrorCode(pw: string): AuthErrorCode | null {
  return pw.length < MIN_PASSWORD_LENGTH ? 'weak_password' : null;
}

export function validatePassword(pw: string): string | null {
  const code = passwordErrorCode(pw);
  return code ? AUTH_ERROR_MESSAGES[code] : null;
}

/**
 * Classify raw Supabase auth error text. Never leaks which field was wrong
 * (anti-enumeration); unknown text falls back to `generic`.
 */
export function authErrorCode(raw: string | null | undefined): AuthErrorCode {
  const m = (raw ?? '').toLowerCase();
  if (!m) return 'generic';

  // Better Auth's credential failures, added in Phase 2 — and the ORDER matters.
  // Its message for a bad password is "Invalid email or password"
  // (BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD); "Invalid password" is
  // INVALID_PASSWORD. Both contain the substring "password", so without this
  // clause sitting above the `m.includes('password')` catch-all below, every
  // failed sign-in would be reported to the user as "your password is too weak"
  // instead of "wrong credentials". Supabase's wording ("Invalid login
  // credentials") happened not to collide, which is why the old order worked.
  if (
    m.includes('invalid email or password') ||
    m.includes('invalid password') ||
    // The phone plugin's wording for the same failure.
    m.includes('invalid phone number or password') ||
    m.includes('invalid_phone_number_or_password') ||
    m.includes('invalid_email_or_password') ||
    m.includes('invalid_password') ||
    // No credential row at all — an OAuth-only or invited-never-activated
    // account. Must read as "wrong credentials", never as "no such account":
    // the login form is not an account-existence oracle.
    m.includes('credential account not found')
  ) {
    return 'invalid_credentials';
  }
  if (m.includes('invalid login credentials') || m.includes('invalid_credentials')) {
    return 'invalid_credentials';
  }
  if (m.includes('already registered') || m.includes('already exists') || m.includes('user_already')) {
    return 'account_exists';
  }
  if (m.includes('token has expired') || m.includes('expired') || m.includes('invalid_otp') || m.includes('invalid otp') || m.includes('invalid token') || m.includes('invalid code') || m.includes('incorrect')) {
    return 'invalid_code';
  }
  if (m.includes('rate') || m.includes('too many') || m.includes('over_request_rate')) {
    return 'rate_limited';
  }
  // "Password too short" / "Password too long" land here, which is right.
  if (m.includes('weak') || m.includes('password')) return 'weak_password';
  if (m.includes('not found') || m.includes('no user')) return 'maybe_sent';
  return 'generic';
}

/** Map a raw auth-provider error string to safe, generic, user-facing English copy. */
export function friendlyAuthError(raw: string | null | undefined): string {
  return AUTH_ERROR_MESSAGES[authErrorCode(raw)];
}
