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
  validatePassword,
  friendlyAuthError,
  type ResetChannel,
} from './auth-core';

export type Result = { success: boolean; error?: string };

export async function createTenantProfile(userId: string, fullName: string): Promise<Result> {
  const session = await getServerSession();

  if (!session.data.user || session.data.user.id !== userId) {
    return { success: false, error: 'Unauthorized' };
  }

  // Rate limit account creation: 2 per hour per IP
  try {
    await checkRateLimit(getAccountCreateLimit());
  } catch {
    return { success: false, error: 'Too many requests. Please try again later.' };
  }

  // Sanitize full name
  const sanitizedName = sanitizeText(fullName, { maxLength: 100 });
  if (!sanitizedName) return { success: false, error: 'Invalid name provided.' };

  try {
    const existing = await prisma.profile.findUnique({
      where: { id: userId },
    });

    if (existing) {
      return { success: false, error: 'Profile already exists' };
    }

    await prisma.profile.create({
      data: {
        id: userId,
        full_name: sanitizedName,
        phone_number: session.data.user.phone || '', // phone should be present since they authenticated via SMS OTP
        role: 'tenant',
      },
    });

    return { success: true };
  } catch (err: any) {
    console.error('Failed to create tenant profile:', err);
    return { success: false, error: 'Internal server error' };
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
      return { success: false, error: 'Authentication failed. Please try again.' }; // Generic message
    }
    return { success: true };
  } catch (err: any) {
    console.error('OTP request error:', err);
    return { success: false, error: 'Too many requests. Please try again later.' };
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
      return { success: false, error: 'Invalid verification code.' }; // Generic message
    }

    return { success: true, user: data.user };
  } catch (err: any) {
    console.error('OTP verify error:', err);
    return { success: false, error: 'Too many attempts. Please try again later.' };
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
    return { success: false, error: 'Enter your email or phone and password.' };
  }

  try {
    await checkRateLimit(getPasswordSignInLimit(), id.kind === 'email' ? id.email : id.phone);
  } catch {
    return { success: false, error: 'Too many attempts. Please try again later.' };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithPassword(
      id.kind === 'email' ? { email: id.email, password } : { phone: id.phone, password },
    );
    if (error || !data.user) {
      return { success: false, error: friendlyAuthError(error?.message) };
    }
    return { success: true, user: data.user };
  } catch (err: any) {
    console.error('Password sign-in error:', err);
    return { success: false, error: 'Something went wrong. Please try again.' };
  }
}

// ─── Registration (phone → OTP → name + password) ───────────────────────────

/**
 * Start phone registration: sends an SMS OTP, creating the auth user if needed.
 * (Same underlying grant as `requestOtpAction`; named for the registration flow.)
 */
export async function startPhoneRegistration(phone: string): Promise<Result> {
  const normalized = normalizePhone(phone);
  if (!normalized) return { success: false, error: 'Enter a valid phone number.' };
  return requestOtpAction(normalized);
}

/**
 * Finish registration after OTP verification: set the account password (+ email
 * if provided) and create the tenant Profile. Requires the just-verified session.
 */
export async function completeRegistration(
  userId: string,
  input: { fullName: string; password: string; email?: string },
): Promise<Result> {
  const session = await getServerSession();
  if (!session.data.user || session.data.user.id !== userId) {
    return { success: false, error: 'Unauthorized' };
  }

  try {
    await checkRateLimit(getAccountCreateLimit());
  } catch {
    return { success: false, error: 'Too many requests. Please try again later.' };
  }

  const sanitizedName = sanitizeText(input.fullName, { maxLength: 100 });
  if (!sanitizedName) return { success: false, error: 'Invalid name provided.' };

  const pwError = validatePassword(input.password);
  if (pwError) return { success: false, error: pwError };

  const email = input.email?.trim().toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, error: 'Enter a valid email address.' };
  }

  try {
    const supabase = await createClient();
    // Set password (+ email) on the authenticated user.
    const { error: updErr } = await supabase.auth.updateUser({
      password: input.password,
      ...(email ? { email } : {}),
    });
    if (updErr) return { success: false, error: friendlyAuthError(updErr.message) };

    const existing = await prisma.profile.findUnique({ where: { id: userId } });
    if (existing) {
      // Profile already exists (returning user) — just backfill email if new.
      if (email && existing.email !== email) {
        await prisma.profile.update({ where: { id: userId }, data: { email } });
      }
      return { success: true };
    }

    await prisma.profile.create({
      data: {
        id: userId,
        full_name: sanitizedName,
        phone_number: session.data.user.phone || '',
        email,
        role: 'tenant',
      },
    });
    return { success: true };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return { success: false, error: 'That email or phone is already in use.' };
    }
    console.error('completeRegistration error:', err);
    return { success: false, error: 'Internal server error' };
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
    return { success: false, error: 'Too many attempts. Please try again later.' };
  }

  try {
    const supabase = await createClient();
    if (channel === 'phone') {
      const phone = normalizePhone(identifier);
      if (!phone) return { success: false, error: 'Enter a valid phone number.' };
      await supabase.auth.signInWithOtp({ phone, options: { shouldCreateUser: false } });
    } else {
      const email = identifier.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { success: false, error: 'Enter a valid email address.' };
      }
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
    return { success: false, error: 'Too many attempts. Please try again later.' };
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
      return { success: false, error: friendlyAuthError(error?.message) };
    }
    return { success: true, user: data.user };
  } catch (err: any) {
    console.error('verifyResetOtp error:', err);
    return { success: false, error: 'Something went wrong. Please try again.' };
  }
}

// ─── Complete profile after Google (add a phone) ────────────────────────────

/**
 * Start linking a phone to the current (e.g. Google-authenticated) session by
 * sending a phone-change OTP. Used to finish account setup for a Google user who
 * has no phone yet (phone is the platform's mandatory primary identifier).
 */
export async function startPhoneLink(phone: string): Promise<Result> {
  const session = await getServerSession();
  if (!session.data.user) return { success: false, error: 'Unauthorized' };

  const normalized = normalizePhone(phone);
  if (!normalized) return { success: false, error: 'Enter a valid phone number.' };

  try {
    await checkRateLimit(getOtpRequestLimit(), normalized);
  } catch {
    return { success: false, error: 'Too many requests. Please try again later.' };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser({ phone: normalized });
    if (error) return { success: false, error: friendlyAuthError(error.message) };
    return { success: true };
  } catch (err: any) {
    console.error('startPhoneLink error:', err);
    return { success: false, error: 'Something went wrong. Please try again.' };
  }
}

/**
 * Verify the phone-change OTP and create the tenant Profile for a Google user
 * (no password — they authenticate via Google). Backfills email from the session.
 */
export async function completeProfileWithPhone(
  fullName: string,
  phone: string,
  token: string,
): Promise<Result> {
  const session = await getServerSession();
  if (!session.data.user) return { success: false, error: 'Unauthorized' };
  const userId = session.data.user.id;

  const sanitizedName = sanitizeText(fullName, { maxLength: 100 });
  if (!sanitizedName) return { success: false, error: 'Invalid name provided.' };

  const normalized = normalizePhone(phone);
  if (!normalized) return { success: false, error: 'Enter a valid phone number.' };

  try {
    await checkRateLimit(getOtpVerifyLimit(), normalized);
  } catch {
    return { success: false, error: 'Too many attempts. Please try again later.' };
  }

  try {
    const supabase = await createClient();
    const { error: vErr } = await supabase.auth.verifyOtp({
      phone: normalized,
      token,
      type: 'phone_change',
    });
    if (vErr) return { success: false, error: friendlyAuthError(vErr.message) };

    const email = session.data.user.email?.toLowerCase() ?? null;
    const existing = await prisma.profile.findUnique({ where: { id: userId } });
    if (existing) {
      await prisma.profile.update({
        where: { id: userId },
        data: { phone_number: normalized, ...(email && !existing.email ? { email } : {}) },
      });
    } else {
      await prisma.profile.create({
        data: {
          id: userId,
          full_name: sanitizedName,
          phone_number: normalized,
          email,
          role: 'tenant',
        },
      });
    }
    return { success: true };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return { success: false, error: 'That phone number is already in use.' };
    }
    console.error('completeProfileWithPhone error:', err);
    return { success: false, error: 'Internal server error' };
  }
}

/** Set a new password on the (reset-verified) authenticated session. */
export async function setNewPassword(password: string): Promise<Result> {
  const session = await getServerSession();
  if (!session.data.user) return { success: false, error: 'Unauthorized' };

  const pwError = validatePassword(password);
  if (pwError) return { success: false, error: pwError };

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return { success: false, error: friendlyAuthError(error.message) };
    return { success: true };
  } catch (err: any) {
    console.error('setNewPassword error:', err);
    return { success: false, error: 'Something went wrong. Please try again.' };
  }
}
