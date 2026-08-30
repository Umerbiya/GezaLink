'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession, createClient } from '../auth';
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

/**
 * `error` is user-ready English; `code` is the stable machine code the client
 * uses to render the message in the user's own locale (`auth.errors.<code>`).
 * Both are always set together — never return one without the other.
 */
export type Result = { success: boolean; error?: string; code?: AuthErrorCode };

const fail = (code: AuthErrorCode): Result => ({ success: false, error: authMessage(code), code });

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
  if (!sanitizedName) return fail('invalid_name');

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
        role: 'tenant',
      },
    });

    return { success: true };
  } catch (err: any) {
    console.error('Failed to create tenant profile:', err);
    return fail('generic');
  }
}

export async function requestOtpAction(phone: string): Promise<Result> {
  try {
    await checkRateLimit(getOtpRequestLimit());

    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithOtp({
      phone,
    });

    if (error) {
      console.error('Auth error:', error);
      return fail(authErrorCode(error.message)); // Never leaks which field was wrong
    }
    return { success: true };
  } catch (err: any) {
    console.error('OTP request error:', err);
    return fail('rate_limited');
  }
}

export async function verifyOtpAction(phone: string, token: string): Promise<Result & { user?: any }> {
  try {
    await checkRateLimit(getOtpVerifyLimit(), phone);

    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({
      phone,
      token,
      type: 'sms',
    });

    if (error || !data.user) {
      console.error('Auth verification error:', error);
      return fail('invalid_code');
    }

    return { success: true, user: data.user };
  } catch (err: any) {
    console.error('OTP verify error:', err);
    return fail('rate_limited');
  }
}

// ─── Password sign-in ───────────────────────────────────────────────────────

/**
 * Sign in with an email/phone identifier + password (no OTP). Detects whether
 * the identifier is an email or a phone number and calls the matching Supabase
 * password grant. Errors are always generic (anti-enumeration).
 */
export async function signInWithPassword(
  identifier: string,
  password: string,
): Promise<Result & { user?: any }> {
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
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithPassword(
      id.kind === 'email' ? { email: id.email, password } : { phone: id.phone, password },
    );
    if (error || !data.user) {
      return fail(authErrorCode(error?.message));
    }
    return { success: true, user: data.user };
  } catch (err: any) {
    console.error('Password sign-in error:', err);
    return fail('generic');
  }
}

// ─── Registration (phone → OTP → name + password) ───────────────────────────

/**
 * Start phone registration: sends an SMS OTP, creating the auth user if needed.
 * (Same underlying grant as `requestOtpAction`; named for the registration flow.)
 */
export async function startPhoneRegistration(phone: string): Promise<Result> {
  const normalized = normalizePhone(phone);
  if (!normalized) return fail('invalid_phone');
  return requestOtpAction(normalized);
}

/**
 * Start email registration: sends an email OTP (Supabase magic-link/OTP grant),
 * creating the auth user if needed.
 */
export async function startEmailRegistration(email: string): Promise<Result> {
  const normalized = email.trim().toLowerCase();
  if (!isValidEmail(normalized)) return fail('invalid_email');

  try {
    await checkRateLimit(getOtpRequestLimit(), normalized);
  } catch {
    return fail('rate_limited');
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithOtp({ email: normalized });
    if (error) {
      console.error('Email OTP error:', error);
      return fail(authErrorCode(error.message));
    }
    return { success: true };
  } catch (err: any) {
    console.error('startEmailRegistration error:', err);
    return fail('rate_limited');
  }
}

/** Verify the email registration OTP; establishes a session on success. */
export async function verifyEmailRegistrationOtp(
  email: string,
  token: string,
): Promise<Result & { user?: any }> {
  const normalized = email.trim().toLowerCase();
  try {
    await checkRateLimit(getOtpVerifyLimit(), normalized);
  } catch {
    return fail('rate_limited');
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({
      email: normalized,
      token,
      type: 'email',
    });
    if (error || !data.user) {
      return fail('invalid_code');
    }
    return { success: true, user: data.user };
  } catch (err: any) {
    console.error('verifyEmailRegistrationOtp error:', err);
    return fail('generic');
  }
}

/**
 * Finish registration after OTP verification: set the account password and
 * create the tenant Profile. Derives phone/email from the just-verified session
 * (whichever channel the user registered with). Requires an active session.
 */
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
  if (!sanitizedName) return fail('invalid_name');

  const pwError = passwordErrorCode(input.password);
  if (pwError) return fail(pwError);

  const phone = session.data.user.phone || null;
  const email = session.data.user.email?.toLowerCase() ?? null;

  try {
    const supabase = await createClient();
    const { error: updErr } = await supabase.auth.updateUser({ password: input.password });
    if (updErr) return fail(authErrorCode(updErr.message));

    const existing = await prisma.profile.findUnique({ where: { id: userId } });
    if (existing) return { success: true };

    await prisma.profile.create({
      data: {
        id: userId,
        full_name: sanitizedName,
        phone_number: phone,
        email,
        role: 'tenant',
      },
    });
    return { success: true };
  } catch (err: any) {
    if (err?.code === 'P2002') {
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
export async function startPasswordReset(
  channel: ResetChannel,
  identifier: string,
): Promise<Result> {
  try {
    await checkRateLimit(getPasswordResetLimit(), identifier);
  } catch {
    return fail('rate_limited');
  }

  try {
    const supabase = await createClient();
    if (channel === 'phone') {
      const phone = normalizePhone(identifier);
      if (!phone) return fail('invalid_phone');
      await supabase.auth.signInWithOtp({ phone, options: { shouldCreateUser: false } });
    } else {
      const email = identifier.trim().toLowerCase();
      if (!isValidEmail(email)) return fail('invalid_email');
      await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    }
    // Generic success regardless of whether the account exists.
    return { success: true };
  } catch (err: any) {
    console.error('startPasswordReset error:', err);
    return { success: true }; // never reveal existence
  }
}

/** Verify the reset OTP for the chosen channel; establishes a session on success. */
export async function verifyResetOtp(
  channel: ResetChannel,
  identifier: string,
  token: string,
): Promise<Result & { user?: any }> {
  try {
    await checkRateLimit(getOtpVerifyLimit(), identifier);
  } catch {
    return fail('rate_limited');
  }

  try {
    const supabase = await createClient();
    const { data, error } =
      channel === 'phone'
        ? await supabase.auth.verifyOtp({
            phone: normalizePhone(identifier) ?? identifier,
            token,
            type: 'sms',
          })
        : await supabase.auth.verifyOtp({
            email: identifier.trim().toLowerCase(),
            token,
            type: 'email',
          });

    if (error || !data.user) {
      return fail(authErrorCode(error?.message));
    }
    return { success: true, user: data.user };
  } catch (err: any) {
    console.error('verifyResetOtp error:', err);
    return fail('generic');
  }
}

/** Set a new password on the (reset-verified) authenticated session. */
export async function setNewPassword(password: string): Promise<Result> {
  const session = await getServerSession();
  if (!session.data.user) return fail('unauthorized');

  const pwError = passwordErrorCode(password);
  if (pwError) return fail(pwError);

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return fail(authErrorCode(error.message));
    return { success: true };
  } catch (err: any) {
    console.error('setNewPassword error:', err);
    return fail('generic');
  }
}
