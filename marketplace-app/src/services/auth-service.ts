import { apiClient } from '@/lib/api';
import { authClient, clearBearerToken } from '@/lib/auth-client';
import { detectIdentifier, isEmailContact } from '@/lib/identifier';
import { toE164Ethiopia } from '@/lib/phone';

/**
 * Auth service — the single seam between the app and the backend auth SDK.
 *
 * A person is identified by an Ethiopian phone number OR an email address. Every flow below (sign-in, sign-up, password recovery)
 * has a phone branch and an email branch that mirror each other; a `contact` string with an `@` is the email branch.
 *
 * Backend (Phase 8): Better Auth, via `@/lib/auth-client` (`authClient`) —
 * `apps/api`'s `/v1/auth/*`, proxied to the same instance the portal uses
 * (`packages/auth/src/index.ts`). Every network call to the auth backend lives
 * here so screens/providers stay UI-only. All functions return
 * `{ error?: string, ... }` and never throw — same contract as before.
 *
 * ---------------------------------------------------------------------------
 * The passwordless-signup gap, closed server-side
 * ---------------------------------------------------------------------------
 * Better Auth's `phoneNumber` plugin has no single-OTP "create account + set
 * password" endpoint — `phoneNumber.verify` creates the account (via
 * `signUpOnVerification`) but cannot carry a password. `verifyOtp` below
 * closes that gap with one extra call, right after verification succeeds, to a
 * small route built specifically for this: `POST /v1/account/set-initial-password`
 * (`apps/api/src/routes/v1/auth-set-password.ts`), which uses
 * `@Gezalink/auth/admin`'s `setUserPassword`/`hasCredential` — the same
 * server-only primitive Better Auth's own `auth.api.setPassword` uses, guarded
 * the same way (refuses if a credential already exists, so it can never
 * overwrite a password without `changePassword`'s current-password proof). The
 * password-recovery flow (`verifyOtp`'s other branch + `updatePassword`)
 * has a different-looking but unrelated bridge — see its own comment for why a
 * short-lived, server-round-tripped temp password is used there instead.
 */

export interface AuthServiceResult {
  /** Human-readable error, or the sentinel `'cancelled'` for a user-dismissed OAuth. */
  error?: string;
}

export interface SignUpResult extends AuthServiceResult {
  /** True when the number must still be confirmed via SMS OTP before sign-in. */
  needsVerification?: boolean;
}

/**
 * What the server asks for before an account's phone number changes: its password, or (for an account with none) a code sent to
 * the email or phone it already has. `error` is set only when what was typed was refused.
 */
export interface PhoneVerifyResult extends AuthServiceResult {
  needs?: 'password' | 'code';
  refused?: 'invalid_password' | 'invalid_code' | 'rate_limited';
}

export type IdentityProof = { currentPassword?: string; identityCode?: string };

/** Sentinel used when the user backs out of the OAuth browser (not a real error). */
export const CANCELLED = 'cancelled';

function toMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = String((error as { message: unknown }).message);
    return msg || fallback;
  }
  return fallback;
}

// ── Role / broker standing ─────────────────────────────────────────────────────

/**
 * The signed-in user's platform role, read from the authoritative `profiles` row
 * via the SECURITY DEFINER `get_broker_status` RPC. Returns `null` when there's no
 * session, the profile can't be read, or the network call fails.
 *
 * v2 roles: `admin`, `moderator`, `finance` or `user` (`lib/roles.ts` says which are staff).
 */
export async function fetchMyRole(): Promise<string | null> {
  const { data, error } = await apiClient.call<{ role?: string | null }>('get_broker_status');
  if (error) return null;
  return data?.role ?? null;
}

// ── Pending-flow tracking ────────────────────────────────────────────────────
//
// Better Auth's `phoneNumber` plugin exposes ONE otp-verify endpoint
// (`phoneNumber.verify`) that both creates an account (when the number is new,
// via `signUpOnVerification`) and re-verifies+signs in an existing one — and a
// SEPARATE otp-reset pair (`phoneNumber.requestPasswordReset` +
// `phoneNumber.resetPassword`) purpose-built for password recovery, which
// atomically consumes the OTP and sets the new password in one call and can
// never create an account. `sendOtp`/`verifyOtp` are shared by both
// the sign-up and forgot-password screens with an identical signature (no
// `mode` parameter — see `verify-otp.tsx`), so this module tracks which flow is
// in progress itself, keyed on the phone number, exactly as the old
// `createUser` boolean tried to (but never fully) distinguish.
let pendingSignupPhone: string | null = null;
/** The password the user chose on the sign-up screen, staged alongside the
 * phone number above until `verifyOtp` can attach it — see that
 * function's doc comment. */
let pendingSignupPassword: string | null = null;
let pendingSignupName: string | null = null;
/** Email twin of the two above: the address awaiting its code, with the password and name chosen on the sign-up screen. */
let pendingEmailSignup: { email: string; password: string; name: string } | null = null;

// ── Registration ──────────────────────────────────────────────────────────────

/**
 * Create an account from an Ethiopian phone number + password.
 *
 * GAP vs. Supabase: sends the sign-up OTP (`phoneNumber.sendOtp`) and always
 * returns `needsVerification: true` — Better Auth's phone-OTP sign-up has no
 * "create the session immediately, confirm later" mode the way Supabase's
 * `signUp` did when phone confirmation was off, so this always routes through
 * `/verify-otp` regardless (matching this app's actual production Supabase
 * config, which already had "Confirm phone" on — so no behavior change in
 * practice).
 *
 * `password` is staged (alongside the phone number) rather than sent here:
 * `phoneNumber.verify` (called from `verifyOtp` below) is the only Better
 * Auth endpoint that can CREATE a new user from an OTP, and it never accepts a
 * password itself — `verifyOtp` attaches it in a second call immediately
 * after verification succeeds (see this file's top-level comment and
 * `verifyOtp`'s own).
 */
export async function signUpWithPhone(input: {
  phone: string;
  password: string;
  fullName: string;
}): Promise<SignUpResult> {
  const phone = toE164Ethiopia(input.phone);
  const { error } = await authClient.phoneNumber.sendOtp({ phoneNumber: phone });
  if (error) return { error: toMessage(error) };
  pendingSignupPhone = phone;
  pendingSignupPassword = input.password;
  pendingSignupName = input.fullName.trim();
  return { needsVerification: true };
}

/**
 * Create an account from an email address + password. Mirrors `signUpWithPhone`: the emailed code is sent now, and
 * `verifyOtp` creates the account (the `emailOTP` plugin creates on verify, not on send) and then attaches the staged password.
 */
export async function signUpWithEmail(input: {
  email: string;
  password: string;
  fullName: string;
}): Promise<SignUpResult> {
  const email = input.email.trim().toLowerCase();
  const { error } = await authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' });
  if (error) return { error: toMessage(error) };
  pendingEmailSignup = { email, password: input.password, name: input.fullName.trim() };
  return { needsVerification: true };
}

// ── Sign in ─────────────────────────────────────────────────────────────────

/** Sign in with an email address or an Ethiopian phone number, plus the password. */
export async function signInWithPassword(
  identifier: string,
  password: string,
): Promise<AuthServiceResult> {
  const id = detectIdentifier(identifier);
  if (!id) return { error: 'Enter a valid email address or Ethiopian phone number.' };
  const { error } =
    id.kind === 'email'
      ? await authClient.signIn.email({ email: id.email, password })
      : await authClient.signIn.phoneNumber({ phoneNumber: id.phone, password });
  return error ? { error: toMessage(error) } : {};
}

// ── SMS OTP (signup confirmation + password recovery) ─────────────────────────

/**
 * (Re)send a 6-digit SMS OTP to a phone number. Routes to the right Better Auth
 * endpoint based on which flow is currently in progress for this number (see
 * "Pending-flow tracking" above): the signup OTP (`phoneNumber.sendOtp`) if
 * `signUpWithPhone` was the most recent thing called for this exact number,
 * otherwise the password-reset OTP (`phoneNumber.requestPasswordReset`) — which
 * is always correct for a fresh call from `forgot-password.tsx`, and for a
 * resend from `verify-otp.tsx` in recovery mode (the number was never staged as
 * a pending signup, so it falls through to reset).
 *
 * `createUser` is kept in the signature for call-site compatibility but is no
 * longer the discriminator (see above) — every current call site passes
 * `false` regardless of intent, so it never was a reliable one.
 */
export async function sendOtp(contact: string): Promise<AuthServiceResult> {
  if (isEmailContact(contact)) {
    const email = contact.trim().toLowerCase();
    // A resend during email sign-up sends the sign-in-type code that `verifyOtp` redeems. Anything else is recovery, which uses the
    // purpose-built reset code: it never creates an account and answers the same for an unknown address.
    const { error } =
      pendingEmailSignup?.email === email
        ? await authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' })
        : await authClient.emailOtp.requestPasswordReset({ email });
    return error ? { error: toMessage(error) } : {};
  }
  const e164 = toE164Ethiopia(contact);
  if (e164 === pendingSignupPhone) {
    const { error } = await authClient.phoneNumber.sendOtp({ phoneNumber: e164 });
    return error ? { error: toMessage(error) } : {};
  }
  const { error } = await authClient.phoneNumber.requestPasswordReset({ phoneNumber: e164 });
  return error ? { error: toMessage(error) } : {};
}

/**
 * Recovery flow's own credential, bridging `verifyOtp` and `updatePassword`
 * — see the long comment on `verifyOtp` for why this exists. Cleared the
 * moment `updatePassword` consumes it.
 */
let pendingRecoveryPassword: string | null = null;

/** A short, unguessable, never-displayed password — alive only for the few
 * hundred milliseconds between `resetPasswordPhoneNumber` setting it and
 * `signIn.phoneNumber` using it to mint a session. No crypto RNG dependency
 * needed for that lifetime/purpose; `Math.random` is adequate here. */
function randomTempPassword(): string {
  return `T${Math.random().toString(36).slice(2)}${Date.now().toString(36)}!`;
}

/**
 * Verify a 6-digit SMS code and establish the session.
 *
 * Signup path (`phone === pendingSignupPhone`): calls `phoneNumber.verify`,
 * which both validates the code in real time AND creates the account +
 * session (`signUpOnVerification`, configured server-side). Immediately after,
 * while the staged `pendingSignupPassword` is still in memory, it attaches
 * that password via `POST /v1/account/set-initial-password` (best-effort: the
 * account is already created and the caller already has a session at this
 * point, so a transient failure here must not fail the whole sign-up — see
 * this file's top-level comment for why that route exists and how it's
 * guarded).
 *
 * Recovery path: this is the step that must leave the caller *signed in* —
 * `_layout.tsx`'s root stack only routes to `/reset-password` once
 * `isAuthenticated` is true (`showApp && recoveryPending`), and that screen
 * lives in the authenticated route group, so a passwordless "just remember the
 * OTP for later" approach would leave recovery unable to ever reach it. But
 * Better Auth has no endpoint that verifies a password-reset OTP AND mints a
 * session without also being told the final new password in the same call
 * (`phoneNumber.resetPassword` does both atomically) — and this app's screens
 * collect the OTP and the new password on two separate screens. So this
 * function bridges the gap with a short-lived, randomly-generated password the
 * user never sees: it calls `resetPassword` with that temp password (which
 * both consumes/validates the real OTP in real time — a wrong or expired code
 * throws here, exactly like the old flow — and, per `resetPasswordPhoneNumber`,
 * creates a credential account first if the user had none), then immediately
 * signs in with it to establish a real session. `updatePassword`, called from
 * `reset-password.tsx` moments later, uses that same temp password as
 * `currentPassword` to set the user's REAL chosen password via
 * `authClient.changePassword`.
 */
export async function verifyOtp(contact: string, code: string): Promise<AuthServiceResult> {
  if (isEmailContact(contact)) return verifyEmailOtp(contact.trim().toLowerCase(), code.trim());

  const e164 = toE164Ethiopia(contact);
  if (e164 === pendingSignupPhone) {
    const { error } = await authClient.phoneNumber.verify({ phoneNumber: e164, code: code.trim() });
    if (error) return { error: toMessage(error) };
    pendingSignupPhone = null;

    const password = pendingSignupPassword;
    pendingSignupPassword = null;
    if (password) {
      // Best-effort: session is already live, account already exists. `request()`
      // never rejects (see `@Gezalink/api-client`), so a failure surfaces only as
      // `{error}` here, which is deliberately not checked — it would leave the
      // account passwordless (self-heals via "Forgot password"), not undo a
      // signup that already succeeded.
      await apiClient.request('POST', '/account/set-initial-password', { password });
    }
    // The OTP creates the account without a name. Best-effort, like the password; it can be edited in the profile.
    const name = pendingSignupName;
    pendingSignupName = null;
    if (name) await authClient.updateUser({ name });
    return {};
  }

  const tempPassword = randomTempPassword();
  const { error: resetError } = await authClient.phoneNumber.resetPassword({
    phoneNumber: e164,
    otp: code.trim(),
    newPassword: tempPassword,
  });
  if (resetError) return { error: toMessage(resetError) };

  const { error: signInError } = await authClient.signIn.phoneNumber({
    phoneNumber: e164,
    password: tempPassword,
  });
  if (signInError) return { error: toMessage(signInError) };

  pendingRecoveryPassword = tempPassword;
  return {};
}

/**
 * The email branch of `verifyOtp`.
 *
 * Sign-up (`email` is the staged address): `signIn.emailOtp` validates the code and creates the account and its session, then the
 * staged password is attached through `/account/set-initial-password`. The name is written only when that call set a password, so
 * signing up with an address that already has a password (the code just signs that person in) can never rename their account.
 *
 * Recovery: same temp-password bridge as the phone branch. `emailOtp.resetPassword` consumes the code and sets the temp password,
 * `signIn.email` mints the session, and `updatePassword` later swaps in the real password using the temp one.
 */
async function verifyEmailOtp(email: string, code: string): Promise<AuthServiceResult> {
  if (pendingEmailSignup?.email === email) {
    const { error } = await authClient.signIn.emailOtp({ email, otp: code });
    if (error) return { error: toMessage(error) };

    const { password, name } = pendingEmailSignup;
    pendingEmailSignup = null;
    const { error: passwordError } = await apiClient.request('POST', '/account/set-initial-password', { password });
    if (!passwordError && name) await authClient.updateUser({ name });
    return {};
  }

  const tempPassword = randomTempPassword();
  const { error: resetError } = await authClient.emailOtp.resetPassword({ email, otp: code, password: tempPassword });
  if (resetError) return { error: toMessage(resetError) };

  const { error: signInError } = await authClient.signIn.email({ email, password: tempPassword });
  if (signInError) return { error: toMessage(signInError) };

  pendingRecoveryPassword = tempPassword;
  return {};
}

// ── Verify the phone of a signed-in user (S3.6) ───────────────────────────────

/**
 * Send the one-time code that confirms a phone number for the account that is signed in now. This is not sign-up and not
 * recovery: the user already has a session (a Google sign-in has no phone at all, and a sign-up number may have changed), and the
 * code only ever proves the number. It is the same `phoneNumber.sendOtp` the sign-up uses.
 */
export async function sendMyPhoneOtp(phone: string): Promise<AuthServiceResult> {
  const { error } = await authClient.phoneNumber.sendOtp({ phoneNumber: toE164Ethiopia(phone) });
  return error ? { error: toMessage(error) } : {};
}

/**
 * Confirm that code. `updatePhoneNumber` makes Better Auth attach the number to the signed-in account (and mark it verified)
 * instead of signing someone in by it. The server's `callbackOnVerification` then records the approved `phone` verification, which
 * is what the submit gate (`phone_not_verified`) and the Phone verified badge read (`packages/auth/src/phone-verification.ts`).
 */
export async function verifyMyPhoneOtp(phone: string, code: string, proof: IdentityProof = {}): Promise<PhoneVerifyResult> {
  const { error } = await authClient.phoneNumber.verify({
    phoneNumber: toE164Ethiopia(phone),
    code: code.trim(),
    updatePhoneNumber: true,
    ...proof,
  });
  if (!error) return {};
  // Refused before the SMS code was looked at, so the same code is sent again with the proof.
  if (error.code === 'password_required') return { needs: 'password' };
  if (error.code === 'code_required') return { needs: 'code' };
  const refused = error.code === 'invalid_password' || error.code === 'invalid_code' || error.code === 'rate_limited' ? error.code : undefined;
  return { error: toMessage(error), refused };
}

/** Send that confirmation code, to the email (or else the phone) the account already has. */
export async function sendIdentityProofCode(): Promise<AuthServiceResult & { channel?: 'email' | 'phone' }> {
  const { data, error } = await authClient.$fetch<{ channel: 'email' | 'phone' }>('/identity-proof/send-code', { method: 'POST', body: {} });
  return error || !data ? { error: toMessage(error) } : { channel: data.channel };
}

// ── Google OAuth ───────────────────────────────────────────────────────────────

/**
 * "Continue with Google" via `@better-auth/expo`'s built-in social sign-in: the
 * `expoClient` plugin's fetch hook opens the in-app browser
 * (`expo-web-browser`'s `openAuthSessionAsync`) against an authorization-proxy
 * URL the server hands back, and — critically — AWAITS that whole browser round
 * trip (capture the redirect, extract the session cookie, persist it) before
 * `authClient.signIn.social(...)`'s own promise resolves. That replaces this
 * app's previous hand-rolled `expo-auth-session`/`expo-web-browser` redirect
 * parsing (`makeRedirectUri`, `parseRedirectParams`, a portal bounce page)
 * entirely — the plugin does the deep-link handling itself once configured with
 * `scheme: 'gezalink'` (see `@/lib/auth-client`).
 *
 * GAP: the plugin does not surface a distinct "user dismissed the browser"
 * signal the way `WebBrowser.openAuthSessionAsync`'s own return value used to
 * (its internal `if (result.type !== 'success') return;` just no-ops rather
 * than erroring) — so cancellation is *approximated* here by checking whether a
 * session actually landed afterward. This is reliable for "the user closed the
 * browser without completing" but would also read as CANCELLED for the rarer
 * case of the browser completing but the resulting session somehow failing to
 * persist; that's an acceptable trade-off since both cases warrant the same
 * "try again" copy the screen shows for `CANCELLED`.
 */
export async function signInWithGoogle(): Promise<AuthServiceResult> {
  const { error } = await authClient.signIn.social({ provider: 'google', callbackURL: '/' });
  if (error) return { error: toMessage(error) };
  const { data } = await authClient.getSession();
  if (!data?.session) return { error: CANCELLED };
  return {};
}

/**
 * Historically parsed OAuth tokens out of a captured redirect URL — Android's
 * own deep-link handling could land on `/auth-callback` before
 * `WebBrowser.openAuthSessionAsync`'s promise settled inside `signInWithGoogle`,
 * so this was the fallback that finished the exchange either way.
 *
 * With `@better-auth/expo`, that whole exchange (opening the browser, capturing
 * the callback, writing the session) happens INSIDE the `expoClient` plugin's
 * own fetch hook, triggered by the same `signIn.social()` call — there are no
 * raw tokens/codes in the redirect URL for this screen to parse any more (the
 * plugin's proxy round trip carries an opaque `cookie` param it already
 * consumed). So this is now a no-op: `auth-callback.tsx`'s spinner is only ever
 * dismissed by the root layout's own session-based routing once the plugin's
 * internal flow finishes, whether or not this function runs. Kept (rather than
 * deleting the screen) so `/auth-callback` remains a harmless landing spot for
 * whichever deep-link listener wins the race.
 */
export async function completeOAuthRedirect(url: string): Promise<AuthServiceResult> {
  void url;
  return {};
}

// ── Password reset ────────────────────────────────────────────────────────────

/**
 * Set a new password.
 *
 * Recovery flow (the only flow any current screen exercises — see
 * `reset-password.tsx`): the session active at this point was established by
 * `verifyOtp` with a short-lived, randomly-generated temp password (see
 * that function's doc comment) — this call uses it as `currentPassword` on
 * Better Auth's client-callable `/change-password`, which requires it, to set
 * the user's real chosen password. Clears the stashed temp password either way
 * (a failed attempt should not leave stale state for a retry to reuse
 * incorrectly — the retry calls this again with the temp password still valid
 * server-side, so re-reading it once more would work, but explicitly clearing
 * keeps this function idempotent-safe rather than relying on that).
 *
 * No pending recovery password (not reachable from any current screen — kept
 * only so the exported signature never throws): falls back to `changePassword`
 * with an empty current-password guess, which will correctly fail server-side
 * rather than silently no-op.
 */
export async function updatePassword(newPassword: string): Promise<AuthServiceResult> {
  const currentPassword = pendingRecoveryPassword ?? '';
  const { error } = await authClient.changePassword({ newPassword, currentPassword });
  pendingRecoveryPassword = null;
  return error ? { error: toMessage(error) } : {};
}

// ── Profile ───────────────────────────────────────────────────────────────────

/**
 * Persist editable profile fields. Used both to backfill the full name after
 * OTP verification and from the profile screen. A no-op (returns success) when
 * there is nothing to write.
 *
 * `fullName` maps to Better Auth's `name` field (`authClient.updateUser`) — the
 * direct equivalent of the old `user_metadata.full_name`/`.name` read in
 * `@/lib/user.ts`. `email` is accepted for signature compatibility but not
 * currently sent anywhere: no screen that calls `updateProfile` ever passes it
 * (`profile.tsx`'s email field is read-only), and Better Auth's email change is
 * a verification-gated flow (`authClient.changeEmail`, not a same-request field
 * on `updateUser`) that would need its own UI to confirm the new address —
 * out of scope for a service-layer-only phase.
 */
export async function updateProfile(fields: {
  fullName?: string;
  email?: string;
}): Promise<AuthServiceResult> {
  const name = fields.fullName?.trim();
  if (!name) return {};
  const { error } = await authClient.updateUser({ name });
  return error ? { error: toMessage(error) } : {};
}

/** End the session. */
export async function signOut(): Promise<void> {
  await authClient.signOut();
  await clearBearerToken();
}
