'use server';

import crypto from 'node:crypto';
import { verifyCredential } from '@Gezalink/auth/admin';
import { cookies } from 'next/headers';
import { prisma, ProfileStatus } from '@Gezalink/database';

import { appError } from './errors';
import { getServerSession } from './auth';
import { checkRateLimit, getPasswordSignInLimit } from './public/rate-limit';
import type { ServerActionResult } from './errors';

/**
 * Session-security primitives (pr.web-portal §6.7).
 *
 * Financial actions (Verify Payment, Confirm Paid, Reversal Approve) require an
 * in-session password re-entry even when the access token is fresh — this limits
 * the blast radius of a walked-away, still-logged-in laptop. We implement a
 * short-lived "sudo" window:
 *
 *   1. reauthenticate(password) re-verifies the CURRENT user's password without
 *      disturbing their live session, then mints a signed, user-bound, 5-minute
 *      cookie.
 *   2. requireRecentReauth() is called at the top of every guarded server action;
 *      it rejects unless a valid, unexpired sudo cookie for THIS user is present.
 *
 * The cookie is an HMAC over `${userId}.${expiresAtMs}` so it cannot be forged or
 * replayed against a different account. httpOnly + secure keep it off the client.
 */

const SUDO_COOKIE = 'portal_sudo';
const SUDO_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

/**
 * The HMAC key for the sudo cookie.
 *
 * Phase 2: this used to be `SUPABASE_SERVICE_ROLE_KEY`, which disappears with
 * Supabase — so the secret had to move anyway. It now reads
 * `BETTER_AUTH_SECRET`, which is the right home for it: the same 32+ byte secret
 * already signs the session cookie and the cookie cache the middleware
 * authorizes `/admin/*` from, so the sudo cookie is no longer trusting a key
 * whose job was API authentication.
 */
function sudoSecret(): string {
  const s = process.env.BETTER_AUTH_SECRET;
  if (!s) {
    throw new Error('[session-security] BETTER_AUTH_SECRET is required to sign sudo cookies.');
  }
  return s;
}

function sign(payload: string): string {
  return crypto.createHmac('sha256', sudoSecret()).update(payload).digest('hex');
}

/** Constant-time compare to avoid signature-timing leaks. */
function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/**
 * Re-verify the signed-in user's password and open a 5-minute sudo window.
 *
 * Phase 2: the old implementation verified the password *by signing in* against a
 * throwaway Supabase client whose cookie adapter discarded the result — the only
 * way to check a credential without rotating the caller's live session. Every
 * re-auth therefore minted a server-side session that was never used and never
 * cleaned up, on the most security-sensitive path in the portal.
 *
 * `verifyCredential()` checks the stored hash directly: no session created, no
 * cookies to discard, and the caller's real session is untouched by
 * construction rather than by suppression. The bcrypt→scrypt upgrade still runs,
 * so a finance user whose only recent action is a payout re-auth also gets
 * migrated off the Supabase hash.
 */
// permissions: n/a — the caller's own session and assignment status, nothing about anyone else
export async function reauthenticate(password: string): Promise<ServerActionResult<{ expiresAt: number }>> {
  if (!password) return { data: null, error: appError('VALIDATION_ERROR', 'Password is required.') };

  const { data: { user }, error: sessErr } = await getServerSession();
  if (sessErr || !user) {
    return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };
  }

  // A held session must not be a place to guess the password at will. Same window as sign-in, keyed on the person.
  try {
    await checkRateLimit(getPasswordSignInLimit(), `reauth:${user.id}`);
  } catch {
    return { data: null, error: appError('RATE_LIMITED', 'Too many attempts. Please try again later.') };
  }

  // Verified by user id, not by email. The old code required `user.email` and
  // bailed without one, which would lock a phone-only staff account out of every
  // financial action; the credential belongs to the user, not to the address.
  const ok = await verifyCredential(user.id, password);
  if (!ok) {
    return { data: null, error: appError('UNAUTHORIZED', 'Incorrect password. Please try again.') };
  }

  const expiresAt = Date.now() + SUDO_WINDOW_MS;
  const payload = `${user.id}.${expiresAt}`;
  const cookieStore = await cookies();
  cookieStore.set(SUDO_COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: Math.ceil(SUDO_WINDOW_MS / 1000),
  });

  return { data: { expiresAt }, error: null };
}

/**
 * Guard for financially sensitive server actions. Returns an AppError unless the
 * caller has a valid, unexpired sudo cookie bound to their own user id. Call this
 * FIRST in Verify Payment / Confirm Paid / Reversal Approve handlers.
 */
// permissions: n/a — the caller's own session and assignment status, nothing about anyone else
export async function requireRecentReauth(): Promise<ServerActionResult<true>> {
  const { data: { user }, error: sessErr } = await getServerSession();
  if (sessErr || !user) {
    return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };
  }

  const cookieStore = await cookies();
  const raw = cookieStore.get(SUDO_COOKIE)?.value;
  if (!raw) {
    return { data: null, error: appError('REAUTH_REQUIRED', 'Please re-enter your password to continue.') };
  }

  const lastDot = raw.lastIndexOf('.');
  const payload = raw.slice(0, lastDot);
  const sig = raw.slice(lastDot + 1);
  const [userId, expStr] = payload.split('.');
  const expiresAt = Number(expStr);

  const valid =
    userId === user.id &&
    Number.isFinite(expiresAt) &&
    expiresAt > Date.now() &&
    safeEqual(sig, sign(payload));

  if (!valid) {
    return { data: null, error: appError('REAUTH_REQUIRED', 'Your confirmation has expired. Please re-enter your password.') };
  }

  return { data: true, error: null };
}

/** Invalidate the sudo window (called on sign-out and after a sensitive action, optional). */
// permissions: n/a — the caller's own session and assignment status, nothing about anyone else
export async function clearReauth(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SUDO_COOKIE);
}

/**
 * Write-path guard for the block/fallback chain (§0.1, §6.2). Rejects any write
 * when the caller's account is suspended or deleted (`profiles.status`). Call this FIRST in every mutating portal server action. Existing
 * in-flight work is respected elsewhere (it is never routed through new writes).
 */
// permissions: n/a — the caller's own session and assignment status, nothing about anyone else
export async function assertActiveAssignment(): Promise<ServerActionResult<true>> {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) {
    return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };
  }
  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
    select: { status: true },
  });
  if (!profile) {
    return { data: null, error: appError('NOT_FOUND', 'Profile not found.') };
  }
  if (profile.status !== ProfileStatus.active) {
    return {
      data: null,
      error: appError('ASSIGNMENT_BLOCKED', 'Your access has been suspended. Contact your administrator.'),
    };
  }
  return { data: true, error: null };
}
