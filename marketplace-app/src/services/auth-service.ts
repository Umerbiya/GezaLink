import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';

import { toE164Ethiopia } from '@/lib/phone';
import { supabase } from '@/lib/supabase';

/**
 * Auth service — the single seam between the app and the backend auth SDK.
 *
 * Backend: Supabase Auth (via `@/lib/supabase`). Every network call to the auth
 * backend lives here so screens/providers stay UI-only. All functions return
 * `{ error?: string, ... }` and never throw.
 *
 * Model (production):
 *  - **Sign up / sign in** use an Ethiopian phone number + password.
 *  - New sign-ups confirm ownership of the number with a 6-digit SMS OTP.
 *  - **Forgot password** re-verifies the number with an SMS OTP, which grants a
 *    session in which the password can be reset. (Supabase's email-link recovery
 *    doesn't apply to phone-first accounts.)
 *  - **Continue with Google** is the diaspora / no-Ethiopian-SIM path.
 *
 * Delivery caveats (backend config, not app code):
 *  - Phone signup + OTP need an SMS provider enabled in Supabase Auth, with
 *    "Confirm phone" turned on so new accounts must verify.
 *  - Google needs the Google provider enabled in Supabase Auth.
 * The client flows below are correct regardless of that config.
 */

export interface AuthServiceResult {
  /** Human-readable error, or the sentinel `'cancelled'` for a user-dismissed OAuth. */
  error?: string;
}

export interface SignUpResult extends AuthServiceResult {
  /** True when the number must still be confirmed via SMS OTP before sign-in. */
  needsVerification?: boolean;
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

// ── Role / broker standing ─────────────────────────────────────────────────────

/**
 * The signed-in user's platform role, read from the authoritative `profiles` row
 * via the SECURITY DEFINER `get_broker_status` RPC. Returns `null` when there's no
 * session, the profile can't be read, or the network call fails.
 *
 * Marketplace-app treats a `local_broker` session as a plain tenant-view session:
 * brokers create and manage listings exclusively in partner-app, so the owner
 * self-listing flow here is closed to them. Consumers gate on this (see
 * `auth-provider`'s `isBroker`). `user_metadata.role` is NOT used — it isn't
 * populated for broker accounts provisioned outside this app.
 */
export async function fetchMyRole(): Promise<string | null> {
  const { data, error } = await supabase.rpc('get_broker_status');
  if (error) return null;
  const role = (data as { role?: string | null } | null)?.role;
  return role ?? null;
}

// ── Registration ──────────────────────────────────────────────────────────────

/**
 * Create an account from an Ethiopian phone number + password. `fullName` (and
 * `email`, when supplied) are attached as `user_metadata` so the profile trigger
 * can populate the `Profile` row.
 *
 * When "Confirm phone" is enabled, Supabase returns no session and the caller
 * must route to OTP verification (`needsVerification: true`). When it's disabled,
 * a session is returned immediately and the user is signed in.
 */
export async function signUpWithPhone(input: {
  phone: string;
  password: string;
  fullName: string;
  email?: string;
}): Promise<SignUpResult> {
  const data: Record<string, string> = { full_name: input.fullName.trim() };
  const email = input.email?.trim();
  if (email) data.email = email;

  const { data: result, error } = await supabase.auth.signUp({
    phone: toE164Ethiopia(input.phone),
    password: input.password,
    options: { data },
  });
  if (error) return { error: toMessage(error) };
  return { needsVerification: !result.session };
}

// ── Sign in ─────────────────────────────────────────────────────────────────

/** Sign in with an Ethiopian phone number + password. */
export async function signInWithPhonePassword(
  phone: string,
  password: string,
): Promise<AuthServiceResult> {
  const { error } = await supabase.auth.signInWithPassword({
    phone: toE164Ethiopia(phone),
    password,
  });
  return error ? { error: toMessage(error) } : {};
}

// ── SMS OTP (signup confirmation + password recovery) ─────────────────────────

/**
 * (Re)send a 6-digit SMS OTP to a phone number.
 * `createUser` guards account creation: `true` for signup-resend, `false` for
 * password recovery (never create an account from the forgot-password screen).
 */
export async function sendPhoneOtp(phone: string, createUser = false): Promise<AuthServiceResult> {
  const { error } = await supabase.auth.signInWithOtp({
    phone: toE164Ethiopia(phone),
    options: { shouldCreateUser: createUser },
  });
  return error ? { error: toMessage(error) } : {};
}

/** Verify a 6-digit SMS code and establish the session. */
export async function verifyPhoneOtp(phone: string, code: string): Promise<AuthServiceResult> {
  const { error } = await supabase.auth.verifyOtp({
    phone: toE164Ethiopia(phone),
    token: code.trim(),
    type: 'sms',
  });
  return error ? { error: toMessage(error) } : {};
}

// ── Google OAuth (Expo Go safe) ───────────────────────────────────────────────

/**
 * "Continue with Google" — Expo Go safe.
 *
 * Uses `expo-auth-session` (`makeRedirectUri`) + Supabase's web OAuth URL opened
 * in `expo-web-browser` (NOT the native `@react-native-google-signin/google-signin`
 * module), so it runs inside Expo Go without a custom dev client.
 *
 * Supabase's redirect-URL allow list only reliably matches stable `https://` entries —
 * Expo Go's `exp://<lan-ip>:<port>/--/...` redirect (which changes per device/network)
 * was observed being silently rejected server-side even when present verbatim in the
 * allow list. So `redirectTo` here is a fixed page on the portal (`/auth/mobile-callback`)
 * that hands off to the real `exp://`/`gezalink://` deep link client-side, inside the
 * same in-app browser session `openAuthSessionAsync` is watching — see that page for
 * details.
 */
/**
 * Turns a captured OAuth redirect URL (tokens or a PKCE code, in the query or
 * fragment) into an established Supabase session. Shared by `signInWithGoogle`
 * (browser-session capture) and the `/auth-callback` screen (fallback for when
 * Android hands the deep link to expo-router's own linking instead of — or in
 * addition to — `openAuthSessionAsync`'s promise).
 */
export async function completeOAuthRedirect(url: string): Promise<AuthServiceResult> {
  const params = parseRedirectParams(url);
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

export async function signInWithGoogle(): Promise<AuthServiceResult> {
  const finalRedirect = makeRedirectUri({ scheme: 'gezalink', path: 'auth-callback' });
  const webBaseUrl = process.env.EXPO_PUBLIC_WEB_BASE_URL;
  if (!webBaseUrl) return { error: 'Google sign-in is not configured.' };
  const bridgeRedirect = `${webBaseUrl}/en/auth/mobile-callback?to=${encodeURIComponent(finalRedirect)}`;

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: bridgeRedirect, skipBrowserRedirect: true },
  });
  if (error) return { error: toMessage(error) };
  if (!data?.url) return { error: 'Could not start Google sign-in.' };

  const result = await WebBrowser.openAuthSessionAsync(data.url, finalRedirect);
  if (result.type !== 'success' || !result.url) {
    // Dismissed / cancelled, OR Android already routed the redirect to the
    // `/auth-callback` screen via expo-router's own deep-link handling before
    // this promise settled — that screen calls `completeOAuthRedirect` itself.
    return { error: CANCELLED };
  }

  return completeOAuthRedirect(result.url);
}

// ── Password reset ────────────────────────────────────────────────────────────

/**
 * Set a new password. Requires an active session — for the forgot-password flow
 * this is the short-lived session minted by verifying the recovery SMS OTP.
 */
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
export async function updateProfile(fields: {
  fullName?: string;
  email?: string;
}): Promise<AuthServiceResult> {
  const data: Record<string, unknown> = {};
  if (fields.fullName?.trim()) data.full_name = fields.fullName.trim();
  if (fields.email?.trim()) data.email = fields.email.trim();
  if (Object.keys(data).length === 0) return {};
  const { error } = await supabase.auth.updateUser({ data });
  return error ? { error: toMessage(error) } : {};
}

/** End the session. */
export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}
