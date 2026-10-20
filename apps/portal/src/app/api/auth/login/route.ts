import { NextRequest, NextResponse } from 'next/server';
import { PORTAL_STAFF_ROLES } from '@Gezalink/api';
import { enforceRatelimit } from '@Gezalink/api/ratelimit';
import { auth } from '@Gezalink/api/auth-server';
import { verifyCredentialByEmail } from '@Gezalink/auth/admin';
import { requiresSecondFactor } from '@Gezalink/auth/two-factor-policy';
import {
  clearFailedLogins,
  loginLockRemainingMs,
  markPasswordVerified,
  recordFailedLogin,
} from '@Gezalink/api/login-lockout';
import { prisma } from '@Gezalink/database';

/**
 * Portal login — factor 1 of 2 (pr.web-portal §6.7).
 *
 * With REQUIRE_2FA=true the password is verified here but DOES NOT grant a
 * session. Instead we send a one-time code to the account email and hand the
 * client off to /auth/verify-2fa, where verifying the code (factor 2) is what
 * actually establishes the session. This keeps a stolen password alone
 * insufficient to enter the portal. super_admin, city_admin and city_finance
 * always take this path; REQUIRE_2FA=true extends it to every staff role, and
 * unset, the password alone signs the other roles in. The session hook in
 * packages/auth refuses any other way of minting a session for those roles.
 *
 * ---------------------------------------------------------------------------
 * What Phase 2 changed (docs/api/migration-to-rest-api.md §2.7)
 * ---------------------------------------------------------------------------
 * The flow, the error strings and the response contract (`{ needs2fa, email }`)
 * are identical. Two mechanisms underneath are not:
 *
 * - **Factor 1 no longer mints a session it then throws away.** The old code
 *   called `signInWithPassword` against a Supabase client whose cookie adapter
 *   discarded everything, which verified the password *by signing in* and left a
 *   server-side session behind on every attempt, successful or not.
 *   `verifyCredentialByEmail()` checks the credential directly — no session, no
 *   cookie to discard — and still performs the transparent bcrypt→scrypt upgrade
 *   (`packages/auth/src/legacy-password.ts`), so the 22 users carrying a Supabase
 *   bcrypt hash keep their passwords and get migrated on first login.
 *
 * - **The one-time code is ours to send.** GoTrue owned this email, which is why
 *   the old comment here said "enable Email OTP in Supabase Auth and include
 *   {{ .Token }} in the template" — a backend setting no one could see from the
 *   code. It is now `emailOTP` + `sendAuthOtpEmail()` in
 *   `packages/api/src/email.ts`, configured by EMAIL_PROVIDER / EMAIL_FROM.
 *
 * One ordering detail preserved exactly: eligibility (profile exists, staff role,
 * not revoked) is checked BEFORE the code is sent, so a non-staff account never
 * receives a portal login code.
 */
const STAFF_ROLES = new Set<string>(PORTAL_STAFF_ROLES);

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    // First hop only: the header is a comma-separated chain once a proxy appends.
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
    await enforceRatelimit(`login:${ip}`);

    const formData = await request.formData();
    const email = (formData.get('email') as string)?.trim().toLowerCase();
    const password = formData.get('password') as string;

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    // ── Per-account lockout (P4.1): checked BEFORE the password so a correct
    // guess during the lock does not succeed. Same answer for unknown emails.
    const lockedMs = await loginLockRemainingMs(email);
    if (lockedMs > 0) {
      return NextResponse.json(
        {
          error: `Too many failed sign-in attempts. Try again in ${Math.ceil(lockedMs / 60_000)} minutes.`,
        },
        { status: 429 },
      );
    }

    // ── Factor 1: verify the password, without establishing a session ────────
    const { ok, user } = await verifyCredentialByEmail(email, password);
    if (!ok || !user) {
      await recordFailedLogin(email);
      // Same message for "no such account", "no password set" and "wrong
      // password" — the login form must not be an account-existence oracle.
      return NextResponse.json({ error: 'Invalid login credentials.' }, { status: 401 });
    }

    await clearFailedLogins(email);

    // ── Portal eligibility: profile exists, staff role, not revoked ─────────
    const profile = await prisma.profile.findUnique({
      where: { id: user.id },
      select: { role: true, assignment_status: true },
    });

    if (!profile) {
      return NextResponse.json(
        { error: 'No portal account found for this email address. If you believe this is an error, please contact your administrator.' },
        { status: 403 },
      );
    }
    if (!STAFF_ROLES.has(profile.role)) {
      return NextResponse.json(
        { error: `Your account role (${profile.role}) does not have access to the portal. Only staff may sign in here.` },
        { status: 403 },
      );
    }
    if (profile.assignment_status === 'revoked') {
      return NextResponse.json(
        { error: 'Your access has been revoked. Contact your Super Admin.' },
        { status: 403 },
      );
    }

    // ── Factor 2 ────────────────────────────────────────────────────────────
    // Mandatory for super_admin, city_admin and city_finance (P4.1) whatever the
    // flag says; REQUIRE_2FA=true extends it to every other staff role. Without
    // it the password alone signs the user in, through the normal endpoint, so
    // the session is a real one and its Set-Cookie headers are forwarded as-is.
    // Read at request time (server-only, not NEXT_PUBLIC_), so flipping the flag
    // needs a container restart, not a rebuild.
    if (!requiresSecondFactor(profile.role)) {
      const signedIn = await auth.api.signInEmail({
        body: { email: user.rawEmail, password },
        asResponse: true,
      });
      const response = NextResponse.json({ needs2fa: false });
      signedIn.headers.getSetCookie().forEach((cookie) => response.headers.append('set-cookie', cookie));
      return response;
    }

    // ── Factor 2 dispatch: email the one-time code ──────────────────────────
    // The proof lets the session hook tell this flow from a direct call to
    // Better Auth's /sign-in/email-otp with only a mailbox code.
    await markPasswordVerified(email);
    try {
      await auth.api.sendVerificationOTP({ body: { email: user.rawEmail, type: 'sign-in' } });
    } catch (otpError) {
      console.error('[/api/auth/login] email OTP dispatch failed:', otpError);
      return NextResponse.json(
        { error: 'Could not send your verification code. Please try again shortly.' },
        { status: 502 },
      );
    }

    // No session cookies set — the client routes to the 2FA step.
    return NextResponse.json({ needs2fa: true, email });
  } catch (err) {
    console.error('[/api/auth/login] Unexpected error:', err);
    const message = err instanceof Error ? err.message : '';
    if (message.includes('Rate limit')) {
      return NextResponse.json({ error: message }, { status: 429 });
    }
    return NextResponse.json({ error: 'Internal server error. Please try again.' }, { status: 500 });
  }
}
