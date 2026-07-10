'use server';

import crypto from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { prisma, AssignmentStatus } from '@Gezalink/database';

import { appError } from './errors';
import { getServerSession } from './auth';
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

function sudoSecret(): string {
  const s = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!s) throw new Error('[session-security] SUPABASE_SERVICE_ROLE_KEY is required to sign sudo cookies.');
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
 * Uses a throwaway Supabase client whose cookie adapter is a no-op, so the
 * password check never rewrites the caller's real session cookies (a successful
 * signInWithPassword would otherwise rotate the active session).
 */
export async function reauthenticate(password: string): Promise<ServerActionResult<{ expiresAt: number }>> {
  if (!password) return { data: null, error: appError('VALIDATION_ERROR', 'Password is required.') };

  const { data: { user }, error: sessErr } = await getServerSession();
  if (sessErr || !user?.email) {
    return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };
  }

  // No-op cookie adapter: verify credentials without mutating the live session.
  const verifier = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );

  const { error } = await verifier.auth.signInWithPassword({ email: user.email, password });
  if (error) {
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
export async function clearReauth(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SUDO_COOKIE);
}

/**
 * Write-path guard for the block/fallback chain (§0.1, §6.2). Rejects any write
 * when the caller's role assignment is BLOCKED or REVOKED — they are excluded
 * from new work. Call this FIRST in every mutating portal server action. Existing
 * in-flight work is respected elsewhere (it is never routed through new writes).
 */
export async function assertActiveAssignment(): Promise<ServerActionResult<true>> {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) {
    return { data: null, error: appError('UNAUTHORIZED', 'You are not signed in.') };
  }
  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
    select: { assignment_status: true },
  });
  if (!profile) {
    return { data: null, error: appError('NOT_FOUND', 'Profile not found.') };
  }
  if (profile.assignment_status !== AssignmentStatus.active) {
    return {
      data: null,
      error: appError('ASSIGNMENT_BLOCKED', 'Your access has been blocked. Contact your administrator.'),
    };
  }
  return { data: true, error: null };
}
