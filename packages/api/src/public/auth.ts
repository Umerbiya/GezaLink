'use server';

import { prisma } from '@Gezalink/database';
import {
  containsPhoneNumber, isPlaceholderName, isProfileEmailTaken, parseSetCookieHeader, toCookieOptions,
} from '@Gezalink/auth';
import { sendPasswordChangedEmail } from '../email';
import {
  consumePasswordSetup, findAuthUserByEmail, findAuthUserByPhone, grantPasswordSetup, hasCredential, setUserPassword,
} from '@Gezalink/auth/admin';
import { cookies, headers } from 'next/headers';

import { auth } from '../auth-server';
import { getServerSession } from '../auth';
import {
  checkRateLimit,
  getOtpRequestLimit,
  getOtpVerifyLimit,
  getAccountCreateLimit,
  getPasswordSignInLimit,
  getPasswordResetLimit,
} from './rate-limit';
import { sanitizeText } from '../sanitize';
import {
  detectIdentifier,
  normalizePhone,
  passwordErrorCode,
  authErrorCode,
  authMessage,
  isValidEmail,
  type AuthErrorCode,
  type ResetChannel,
} from './auth-core';
import { getErrorBodyMessage, getErrorCode, maybeErrorMessage } from '../errors';

/**
 * `error` is user-ready English; `code` is the stable machine code the client
 * uses to render the message in the user's own locale (`auth.errors.<code>`).
 * Both are always set together — never return one without the other.
 */
export type Result = { success: boolean; error?: string; code?: AuthErrorCode };

/** What the sign-in callers read from the session user: its id. */
export type AuthUserRef = { id: string };

const fail = (code: AuthErrorCode): Result => ({ success: false, error: authMessage(code), code });

/**
 * The session as the database has it now, not the 5-minute cookie cache: a password is never set from a revoked session.
 */
async function liveSession() {
  return auth.api.getSession({ headers: await headers(), query: { disableCookieCache: true } });
}

/** A one-time code has just been checked: the new session may set a password, once. */
async function allowPasswordSetup(userId: string, sessionToken: string | null | undefined): Promise<void> {
  if (sessionToken) await grantPasswordSetup(userId, sessionToken);
}

/**
 * Hand the session cookies Better Auth just issued to the browser.
 *
 * Calling `auth.api.*` from a Server Action returns the cookies as a `Set-Cookie`
 * header on the call's own response, which nothing forwards: this instance does not
 * use the `nextCookies()` plugin (it is shared with `apps/api`, which has no
 * `next/headers`). Without this, verifying a code "succeeds" but the browser never
 * receives the session, and the very next step (choose a password, finish the
 * profile) finds no session and says "Your session has expired".
 */
async function adoptSessionCookies(responseHeaders: Headers | null | undefined): Promise<void> {
  const setCookie = responseHeaders?.get('set-cookie');
  if (!setCookie) return;
  const jar = await cookies();
  parseSetCookieHeader(setCookie).forEach((value, name) => {
    if (!name) return;
    try {
      jar.set(name, value.value, toCookieOptions(value));
    } catch {
      /* a cookie the runtime refuses must not fail the sign-in */
    }
  });
}

// permissions: n/a — writes the session user's own tenant profile row; the user id comes from the session, never from the argument's authority
export async function createTenantProfile(userId: string, fullName: string): Promise<Result> {
  const session = await getServerSession();

  if (!session.data.user || session.data.user.id !== userId) {
    return fail('unauthorized');
  }

  // Rate limit account creation: 2 per hour per IP
  try {
    await checkRateLimit(getAccountCreateLimit());
  } catch {
    return fail('rate_limited');
  }

  // Sanitize full name
  const sanitizedName = sanitizeText(fullName, { maxLength: 100 });
  if (!sanitizedName || containsPhoneNumber(sanitizedName)) return fail('invalid_name');

  try {
    const existing = await prisma.profile.findUnique({
      where: { id: userId },
    });

    if (existing) {
      return fail('identity_taken');
    }

    await prisma.profile.create({
      data: {
        id: userId,
        full_name: sanitizedName,
        phone_number: session.data.user.phone || null,
        email: session.data.user.email?.toLowerCase() ?? null,
        role: 'user',
      },
    });

    return { success: true };
  } catch (err: unknown) {
    console.error('Failed to create tenant profile:', err);
    return fail('generic');
  }
}
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function requestOtpAction(phone: string): Promise<Result> {
  try {
    // Per caller and, as on the HTTP route, per number: many addresses must not be able to text one phone without bound.
    await checkRateLimit(getOtpRequestLimit());
    await checkRateLimit(getOtpRequestLimit(), phone.replace(/\D/g, '').slice(-9));

    // Create-if-absent, matching Supabase's default `shouldCreateUser: true`:
    // this is the phone signup/login entry point, so a first-time number must be
    // able to receive a code. The no-create paths gate on existence explicitly —
    // see `startPasswordReset` below.
    await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
    return { success: true };
  } catch (err: unknown) {
    console.error('OTP request error:', err);
    // Never leaks which field was wrong.
    return fail(authErrorCode(maybeErrorMessage(err) ?? getErrorBodyMessage(err)));
  }
}
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function verifyOtpAction(phone: string, token: string): Promise<Result & { user?: AuthUserRef }> {
  // The code was sent to the normalized number (`startPhoneRegistration`), so `0911…` must be checked as `+251911…` too.
  phone = normalizePhone(phone) ?? phone;
  try {
    await checkRateLimit(getOtpVerifyLimit(), phone);

    // Establishes the session (Better Auth sets the cookie through next/headers).
    const { headers: out, response } = await auth.api.verifyPhoneNumber({
      body: { phoneNumber: phone, code: token },
      headers: await headers(),
      returnHeaders: true,
    });
    if (!response?.user) return fail('invalid_code');
    await adoptSessionCookies(out);
    await allowPasswordSetup(response.user.id, response.token);

    return { success: true, user: response.user };
  } catch (err: unknown) {
    const message = getErrorBodyMessage(err) ?? maybeErrorMessage(err);
    console.error('OTP verify error:', message ?? err);
    // A wrong or expired code is the common case; only a limiter says "too many".
    const code = authErrorCode(message);
    return fail(code === 'generic' ? 'invalid_code' : code);
  }
}

// ─── Password sign-in ───────────────────────────────────────────────────────

/**
 * Sign in with an email/phone identifier + password (no OTP). Detects whether
 * the identifier is an email or a phone number and calls the matching password
 * grant. Errors are always generic (anti-enumeration).
 *
 * Phase 2: the phone branch is why this cannot simply be `auth.api.signInEmail`.
 * Better Auth's phone sign-in is `signInPhoneNumber`, and phone-only accounts
 * carry a synthetic email they must never be addressed by, so the identifier is
 * resolved to a user first and then signed in through the matching endpoint.
 */
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function signInWithPassword(
  identifier: string,
  password: string,
): Promise<Result & { user?: AuthUserRef }> {
  const id = detectIdentifier(identifier);
  if (!id || !password) {
    return fail('invalid_identifier');
  }

  try {
    await checkRateLimit(getPasswordSignInLimit(), id.kind === 'email' ? id.email : id.phone);
  } catch {
    return fail('rate_limited');
  }

  try {
    const requestHeaders = await headers();
    const { headers: out, response: result } =
      id.kind === 'email'
        ? await auth.api.signInEmail({ body: { email: id.email, password }, headers: requestHeaders, returnHeaders: true })
        : await auth.api.signInPhoneNumber({
            body: { phoneNumber: id.phone, password },
            headers: requestHeaders,
            returnHeaders: true,
          });
    if (!result?.user) return fail('invalid_credentials');
    await adoptSessionCookies(out);
    return { success: true, user: result.user };
  } catch (err: unknown) {
    // Better Auth throws an APIError rather than returning `{ error }`.
    // `authErrorCode` was extended in Phase 2 to classify its wording — notably
    // "Invalid email or password", which contains the substring "password" and
    // would otherwise be reported to the user as "your password is too weak".
    const message = getErrorBodyMessage(err) ?? maybeErrorMessage(err);
    console.error('Password sign-in error:', message ?? err);
    return fail(authErrorCode(message));
  }
}

// ─── Registration (phone → OTP → name + password) ───────────────────────────

/**
 * Start phone registration: sends an SMS OTP, creating the auth user if needed.
 * (Same underlying grant as `requestOtpAction`; named for the registration flow.)
 */
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function startPhoneRegistration(phone: string): Promise<Result> {
  const normalized = normalizePhone(phone);
  if (!normalized) return fail('invalid_phone');
  return requestOtpAction(normalized);
}

/**
 * Start email registration: sends an email OTP, creating the auth user if needed.
 *
 * Create-if-absent is correct HERE and nowhere else in this file — this is the
 * registration entry point. `verifyEmailRegistrationOtp` is what actually creates
 * the account (the `emailOTP` plugin creates on verify, not on send).
 */
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function startEmailRegistration(email: string): Promise<Result> {
  const normalized = email.trim().toLowerCase();
  if (!isValidEmail(normalized)) return fail('invalid_email');

  try {
    await checkRateLimit(getOtpRequestLimit(), normalized);
  } catch {
    return fail('rate_limited');
  }

  try {
    await auth.api.sendVerificationOTP({ body: { email: normalized, type: 'sign-in' } });
    return { success: true };
  } catch (err: unknown) {
    const message = getErrorBodyMessage(err) ?? maybeErrorMessage(err);
    console.error('Email OTP error:', message ?? err);
    return fail(authErrorCode(message));
  }
}

/** Verify the email registration OTP; establishes a session on success. */
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function verifyEmailRegistrationOtp(
  email: string,
  token: string,
): Promise<Result & { user?: AuthUserRef }> {
  const normalized = email.trim().toLowerCase();
  try {
    await checkRateLimit(getOtpVerifyLimit(), normalized);
  } catch {
    return fail('rate_limited');
  }

  try {
    const { headers: out, response: result } = await auth.api.signInEmailOTP({
      body: { email: normalized, otp: token },
      headers: await headers(),
      returnHeaders: true,
    });
    if (!result?.user) return fail('invalid_code');
    await adoptSessionCookies(out);
    await allowPasswordSetup(result.user.id, result.token);
    return { success: true, user: result.user };
  } catch (err: unknown) {
    console.error('verifyEmailRegistrationOtp error:', getErrorBodyMessage(err) ?? err);
    return fail('invalid_code');
  }
}

/**
 * Finish registration after OTP verification: set the account password and
 * create the tenant Profile. Derives phone/email from the just-verified session
 * (whichever channel the user registered with). Requires the single-use proof the
 * code check left on that session: a session alone cannot set a password.
 */
// permissions: n/a — completes the session user's own profile; the user id comes from the session
export async function completeRegistration(
  userId: string,
  input: { fullName: string; password: string },
): Promise<Result> {
  const session = await getServerSession();
  if (!session.data.user || session.data.user.id !== userId) {
    return fail('unauthorized');
  }

  try {
    await checkRateLimit(getAccountCreateLimit());
  } catch {
    return fail('rate_limited');
  }

  const sanitizedName = sanitizeText(input.fullName, { maxLength: 100 });
  if (!sanitizedName || containsPhoneNumber(sanitizedName)) return fail('invalid_name');

  const pwError = passwordErrorCode(input.password);
  if (pwError) return fail(pwError);

  const phone = session.data.user.phone || null;
  const email = session.data.user.email?.toLowerCase() ?? null;

  try {
    // The one-time code that got us here is the proof of identity, spent here. Neither of Better Auth's
    // two endpoints fits: `changePassword` demands a current password this user has
    // never had, and `setPassword` throws PASSWORD_ALREADY_SET if one somehow
    // exists (someone registering again with their own number or address, which is a
    // recovery). `setUserPassword` handles both, and keeps THIS session alive while dropping any others.
    const current = await liveSession();
    const token = current?.session?.token;
    if (!token || current.user.id !== userId || !(await consumePasswordSetup(userId, token))) return fail('unauthorized');
    const replaced = await hasCredential(userId);
    await setUserPassword(userId, input.password, { keepSessionToken: token });
    if (replaced && email) void sendPasswordChangedEmail(email);

    // The auth user-create hook has normally made the profile already, with a made-up name: the typed one replaces it here.
    const existing = await prisma.profile.findUnique({ where: { id: userId }, select: { full_name: true, email: true } });
    if (existing) {
      if (isPlaceholderName(existing.full_name, existing.email ?? email)) {
        await prisma.profile.update({ where: { id: userId }, data: { full_name: sanitizedName } });
        await prisma.ba_user.update({ where: { id: userId }, data: { name: sanitizedName } });
      }
      return { success: true };
    }

    const data = { id: userId, full_name: sanitizedName, phone_number: phone, email, role: 'user' as const };
    try {
      await prisma.profile.create({ data });
    } catch (err: unknown) {
      // R2.5 (AUD-006 c): another profile may hold this address (the member form used to accept any string). The phone is the person's
      // identity here, so the profile is created without the email rather than refused; a clash on the phone still ends as `identity_taken`.
      if (!email || !isProfileEmailTaken(err)) throw err;
      console.warn(`[auth] completeRegistration: profiles.email is held by another profile; creating the profile of ${userId} with email NULL`);
      await prisma.profile.create({ data: { ...data, email: null } });
    }
    return { success: true };
  } catch (err: unknown) {
    if (getErrorCode(err) === 'P2002') {
      return fail('identity_taken');
    }
    console.error('completeRegistration error:', err);
    return fail('generic');
  }
}

// ─── Forgot password (channel choice → OTP → new password) ──────────────────

/**
 * Start a password reset by sending an OTP to the chosen channel. Always reports
 * success for a non-existent account (anti-enumeration); only real rate-limit /
 * transport failures surface an error.
 */
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function startPasswordReset(
  channel: ResetChannel,
  identifier: string,
): Promise<Result> {
  try {
    await checkRateLimit(getPasswordResetLimit(), normalizePhone(identifier) ?? identifier.trim().toLowerCase());
  } catch {
    return fail('rate_limited');
  }

  try {
    if (channel === 'phone') {
      const phone = normalizePhone(identifier);
      if (!phone) return fail('invalid_phone');
      // >> This existence check IS `shouldCreateUser: false`. <<
      //
      // Supabase expressed "send an OTP, but do not create an account if there
      // isn't one" as an option on the call. Better Auth has no per-call
      // equivalent — its `emailOTP`/`phoneNumber` plugins take a single
      // `disableSignUp` flag, and it must stay false because registration
      // legitimately creates accounts through the same plugins
      // (`startEmailRegistration` above). So the guard moves here, to the call
      // site that needs it, and the plan's §2.7 warning is what it is guarding
      // against: without it, "I forgot my password" silently becomes "create me
      // an account", and a stranger's typo'd phone number becomes a real user.
      if (await findAuthUserByPhone(phone)) {
        await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
      }
    } else {
      const email = identifier.trim().toLowerCase();
      if (!isValidEmail(email)) return fail('invalid_email');
      const user = await findAuthUserByEmail(email);
      if (user) {
        /**
         * `type: 'sign-in'`, NOT `'forget-password'` — and this is not a slip.
         *
         * The `emailOTP` plugin namespaces each code by its type: an OTP sent with
         * `type: 'forget-password'` is stored under
         * `toOTPIdentifier('forget-password', email)`, while `signInEmailOTP` — which
         * `verifyResetOtp()` below uses to verify the code AND establish the session
         * the subsequent `setNewPassword()` needs — only ever reads
         * `toOTPIdentifier('sign-in', email)`. Sending under the other key would
         * mean every emailed reset code came back "incorrect or expired".
         *
         * `'sign-in'` is also the honest description of what this flow does: the
         * code signs the user in, and being signed in is what authorizes setting a
         * new password. Better Auth's purpose-built
         * `/email-otp/request-password-reset` + `/email-otp/reset-password` pair
         * verifies and sets the password in ONE call, which does not fit this UI's
         * three steps (send → verify → choose a password on a separate screen).
         */
        await auth.api.sendVerificationOTP({ body: { email: user.rawEmail, type: 'sign-in' } });
      }
    }
    // Generic success regardless of whether the account exists — including when
    // we deliberately sent nothing above. That silence is the anti-enumeration
    // property: the response must look identical either way.
    return { success: true };
  } catch (err: unknown) {
    console.error('startPasswordReset error:', getErrorBodyMessage(err) ?? err);
    return { success: true }; // never reveal existence
  }
}

/** Verify the reset OTP for the chosen channel; establishes a session on success. */
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function verifyResetOtp(
  channel: ResetChannel,
  identifier: string,
  token: string,
): Promise<Result & { user?: AuthUserRef }> {
  try {
    await checkRateLimit(getOtpVerifyLimit(), normalizePhone(identifier) ?? identifier.trim().toLowerCase());
  } catch {
    return fail('rate_limited');
  }

  try {
    const requestHeaders = await headers();
    if (channel === 'phone') {
      const phone = normalizePhone(identifier) ?? identifier;
      const { headers: out, response: result } = await auth.api.verifyPhoneNumber({
        body: { phoneNumber: phone, code: token },
        headers: requestHeaders,
        returnHeaders: true,
      });
      if (!result?.user) return fail('invalid_code');
      await adoptSessionCookies(out);
      await allowPasswordSetup(result.user.id, result.token);
      return { success: true, user: result.user };
    }

    // Same no-create guard as `startPasswordReset`: `signInEmailOTP` would
    // create the account, and a reset flow must never be able to.
    const email = identifier.trim().toLowerCase();
    const existing = await findAuthUserByEmail(email);
    if (!existing) return fail('invalid_code');

    const { headers: out, response: result } = await auth.api.signInEmailOTP({
      body: { email: existing.rawEmail, otp: token },
      headers: requestHeaders,
      returnHeaders: true,
    });
    if (!result?.user) return fail('invalid_code');
    await adoptSessionCookies(out);
    await allowPasswordSetup(result.user.id, result.token);
    return { success: true, user: result.user };
  } catch (err: unknown) {
    const message = getErrorBodyMessage(err) ?? maybeErrorMessage(err);
    console.error('verifyResetOtp error:', message ?? err);
    const code = authErrorCode(message);
    return fail(code === 'generic' ? 'invalid_code' : code);
  }
}

/** Set a new password on the (reset-verified) authenticated session. */
// permissions: n/a — authentication entry point: the credential being presented (OTP, password, reset code, or the just-issued session) is the authorization; there is no role to check
export async function setNewPassword(password: string): Promise<Result> {
  const session = await getServerSession();
  if (!session.data.user) return fail('unauthorized');

  const pwError = passwordErrorCode(password);
  if (pwError) return fail(pwError);

  try {
    // A forgot-password reset. The caller proved identity with an OTP (spent below), not with
    // their old password — which they have by definition forgotten — so
    // `changePassword` cannot be used; and `setPassword` would throw
    // PASSWORD_ALREADY_SET, which is the normal case here. See
    // `setUserPassword`'s header.
    //
    // Their current session survives (they just verified a code and expect to land
    // signed in); every OTHER session is dropped, which is what makes this a real
    // recovery action if the account was compromised.
    const current = await liveSession();
    if (!current?.user?.id || !(await consumePasswordSetup(current.user.id, current.session.token))) return fail('unauthorized');
    await setUserPassword(current.user.id, password, { keepSessionToken: current.session?.token });
    if (current.user.email) void sendPasswordChangedEmail(current.user.email);
    return { success: true };
  } catch (err: unknown) {
    const message = getErrorBodyMessage(err) ?? maybeErrorMessage(err);
    console.error('setNewPassword error:', message ?? err);
    return fail(authErrorCode(message));
  }
}
