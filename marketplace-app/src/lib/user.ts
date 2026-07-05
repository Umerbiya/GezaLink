import type { User } from '@supabase/supabase-js';

/**
 * Profile helpers derived from the Supabase auth user. The full name is stored in
 * `user_metadata.full_name` (set at signup and via the profile-edit screen). Both
 * Google (`name`) and OTP (`full_name`) paths are covered.
 */

interface UserMetadata {
  full_name?: string;
  name?: string;
  role?: string;
}

/** The signed-in user's full name, or `''` if none has been captured yet. */
export function getFullName(user: User | null | undefined): string {
  if (!user) return '';
  const meta = user.user_metadata as UserMetadata | undefined;
  return (meta?.full_name ?? meta?.name ?? '').trim();
}

/** First token of the full name; falls back to phone/email local-part, else "there". */
export function getFirstName(user: User | null | undefined): string {
  const full = getFullName(user);
  if (full) return full.split(/\s+/)[0];
  if (user?.email) return user.email.split('@')[0];
  return 'there';
}

/** Phone in `+2519…` form for prefilling forms, or `''` when signed in by email. */
export function getPhone(user: User | null | undefined): string {
  if (!user?.phone) return '';
  return user.phone.startsWith('+') ? user.phone : `+${user.phone}`;
}
