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

export function validatePassword(pw: string): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return null;
}

/**
 * Map raw Supabase auth error text to safe, generic, user-facing copy. Never
 * leaks which field was wrong (anti-enumeration). Falls back to a generic line.
 */
export function friendlyAuthError(raw: string | null | undefined): string {
  const m = (raw ?? '').toLowerCase();
  if (!m) return 'Something went wrong. Please try again.';
  if (m.includes('invalid login credentials') || m.includes('invalid_credentials')) {
    return 'Incorrect credentials. Check your details and try again.';
  }
  if (m.includes('already registered') || m.includes('already exists') || m.includes('user_already')) {
    return 'An account with these details already exists. Try signing in instead.';
  }
  if (m.includes('token has expired') || m.includes('expired') || m.includes('invalid_otp') || m.includes('invalid token')) {
    return 'That code is invalid or has expired. Request a new one.';
  }
  if (m.includes('rate') || m.includes('too many') || m.includes('over_request_rate')) {
    return 'Too many attempts. Please try again later.';
  }
  if (m.includes('weak') || m.includes('password')) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (m.includes('not found') || m.includes('no user')) {
    // Anti-enumeration: never confirm an account does/doesn't exist.
    return 'If that account exists, we’ve sent a code.';
  }
  return 'Something went wrong. Please try again.';
}
