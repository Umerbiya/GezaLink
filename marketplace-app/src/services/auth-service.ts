import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';

import { toE164Ethiopia } from '@/lib/phone';
import { supabase } from '@/lib/supabase';

/**
 * Auth service — the single seam between the app and the backend auth SDK.
 *
 * Backend: Supabase Auth (detected in this project via `@/lib/supabase`). Every
 * network call to the auth backend lives here so screens/providers stay UI-only.
 * All functions return `{ error?: string }` and never throw.
 *
 * Delivery caveats (backend config, not app code):
 *  - Phone OTP needs an SMS provider enabled in Supabase Auth.
 *  - Email OTP needs the email template to expose the `{{ .Token }}` code.
 *  - Google needs the Google provider enabled in Supabase Auth.
 * The client flows below are correct regardless of that config.
 */

export type OtpChannel = 'sms' | 'email';

export interface AuthServiceResult {
  /** Human-readable error, or the sentinel `'cancelled'` for a user-dismissed OAuth. */
  error?: string;
}

/** Sentinel used when the user backs out of the OAuth browser (not a real error). */
export const CANCELLED = 'cancelled';

// Allows the in-app auth browser to auto-dismiss and hand the redirect back to us.
WebBrowser.maybeCompleteAuthSession();

function toMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = String((error as { message: unknown }).message);
    return msg || fallback;
  }
  return fallback;
}

/** Parse OAuth params from either the URL query (`?a=b`) or fragment (`#a=b`). */
function parseRedirectParams(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const chunks = [url.split('#')[1], url.split('?')[1]?.split('#')[0]];
  for (const chunk of chunks) {
    if (!chunk) continue;
    for (const pair of chunk.split('&')) {
      const [k, v] = pair.split('=');
      if (k) out[decodeURIComponent(k)] = decodeURIComponent(v ?? '');
    }
  }
  return out;
}

// ── Phone (primary) ─────────────────────────────────────────────────────────

/**
 * Send a 6-digit SMS OTP to an Ethiopian number; creates the account if new.
 * `fullName`, when provided on signup, is attached as `user_metadata.full_name`
 * (applied at user creation; ignored for an existing account).
 */
export async function signInWithPhone(
  phone: string,
  fullName?: string,
): Promise<AuthServiceResult> {
  const { error } = await supabase.auth.signInWithOtp({
    phone: toE164Ethiopia(phone),
    options: fullName?.trim() ? { data: { full_name: fullName.trim() } } : undefined,
  });
  return error ? { error: toMessage(error) } : {};
}

/** Verify a 6-digit code for a phone number and establish the session. */
export async function verifyOtp(phone: string, code: string): Promise<AuthServiceResult> {
  const { error } = await supabase.auth.verifyOtp({
    phone: toE164Ethiopia(phone),
    token: code.trim(),
    type: 'sms',
  });
  return error ? { error: toMessage(error) } : {};
}

// ── Email (diaspora / fallback) ───────────────────────────────────────────────

/** Send a one-time code to an email address. `fullName` seeds new-account metadata. */
export async function signInWithEmail(
  email: string,
  fullName?: string,
): Promise<AuthServiceResult> {
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim(),
    options: {
      shouldCreateUser: true,
      data: fullName?.trim() ? { full_name: fullName.trim() } : undefined,
    },
  });
  return error ? { error: toMessage(error) } : {};
}

/** Verify a 6-digit code for an email and establish the session. */
export async function verifyEmailOtp(email: string, code: string): Promise<AuthServiceResult> {
  const { error } = await supabase.auth.verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: 'email',
  });
  return error ? { error: toMessage(error) } : {};
}

// ── Google OAuth (Expo Go safe) ───────────────────────────────────────────────

/**
 * "Continue with Google" — Expo Go safe.
 *
 * Uses `expo-auth-session` (`makeRedirectUri`) + Supabase's web OAuth URL opened
 * in `expo-web-browser` (NOT the native `@react-native-google-signin/google-signin`
 * module), so it runs inside Expo Go without a custom dev client. The redirect
 * deep link is captured by `openAuthSessionAsync`; we then set the session from
 * the returned tokens (implicit flow) or exchange the code (PKCE flow).
 */
export async function signInWithGoogle(): Promise<AuthServiceResult> {
  const redirectTo = makeRedirectUri({ scheme: 'Gezalink', path: 'auth-callback' });

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error) return { error: toMessage(error) };
  if (!data?.url) return { error: 'Could not start Google sign-in.' };

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success' || !result.url) {
    // Dismissed / cancelled — let the caller no-op instead of showing an error.
    return { error: CANCELLED };
  }

  const params = parseRedirectParams(result.url);
  if (params.error_description) return { error: params.error_description };

  if (params.access_token && params.refresh_token) {
    const { error: sessErr } = await supabase.auth.setSession({
      access_token: params.access_token,
      refresh_token: params.refresh_token,
    });
    return sessErr ? { error: toMessage(sessErr) } : {};
  }
  if (params.code) {
    const { error: exErr } = await supabase.auth.exchangeCodeForSession(params.code);
    return exErr ? { error: toMessage(exErr) } : {};
  }
  return { error: 'Google sign-in did not return a session.' };
}

// ── Password reset (email recovery) ───────────────────────────────────────────

/**
 * Email a password-reset link. The link deep-links back into the app
 * (`reset-password`), where Supabase establishes a temporary recovery session
 * so {@link updatePassword} can set the new password.
 */
export async function requestPasswordReset(email: string): Promise<AuthServiceResult> {
  const redirectTo = makeRedirectUri({ scheme: 'Gezalink', path: 'reset-password' });
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
  return error ? { error: toMessage(error) } : {};
}

/** Set a new password. Requires an active (recovery or normal) session. */
export async function updatePassword(newPassword: string): Promise<AuthServiceResult> {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  return error ? { error: toMessage(error) } : {};
}

// ── Profile ───────────────────────────────────────────────────────────────────

/**
 * Persist editable profile fields to the auth user's `user_metadata`. Used both
 * to backfill the full name after OTP verification and from the profile screen.
 * A no-op (returns success) when there is nothing to write.
 */
export async function updateProfile(fields: { fullName?: string }): Promise<AuthServiceResult> {
  const data: Record<string, unknown> = {};
  if (fields.fullName?.trim()) data.full_name = fields.fullName.trim();
  if (Object.keys(data).length === 0) return {};
  const { error } = await supabase.auth.updateUser({ data });
  return error ? { error: toMessage(error) } : {};
}

/** End the session. */
export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}
