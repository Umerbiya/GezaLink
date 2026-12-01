import { NextRequest, NextResponse } from 'next/server';
import { isStaffRole, toV2Role } from '@Gezalink/core-sdk/roles';
import { enforceRatelimit } from '@Gezalink/api/ratelimit';
import { auth } from '@Gezalink/api/auth-server';
import { findAuthUserByEmail, revokeAllSessions } from '@Gezalink/auth/admin';
import { prisma } from '@Gezalink/database';

/**
 * Portal login — factor 2 of 2 (pr.web-portal §6.7).
 *
 * Verifies the email OTP sent by /api/auth/login. A successful verify is what
 * establishes the session, so its cookies are attached to this response. We
 * re-check portal eligibility (defence-in-depth) before handing back success.
 *
 * ---------------------------------------------------------------------------
 * What Phase 2 changed (§2.7)
 * ---------------------------------------------------------------------------
 * `verifyOtp({ type: 'email' })` → `auth.api.signInEmailOTP`, and the
 * cookie-collection dance becomes forwarding `Set-Cookie` off the Better Auth
 * response. Two things needed more than a mechanical swap:
 *
 * - **The "not permitted" teardown must kill the session, not just sign out.**
 *   The old code called `supabase.auth.signOut()` on its throwaway client, which
 *   removed the client's cookies. But we are about to NOT forward those cookies
 *   anyway, so that did nothing useful — the server-side session stayed valid and
 *   anyone holding its token could keep using it. `revokeAllSessions()` deletes
 *   the row, which is what "tear the just-minted session down" has to mean.
 *
 * - **Signup must be impossible here.** `signInEmailOTP` creates a user when one
 *   does not exist (the `emailOTP` plugin's `disableSignUp` is false, because
 *   marketplace registration legitimately needs that). On this route that would
 *   turn the portal's second factor into a signup form, so existence is checked
 *   explicitly first. This is the semantic Supabase expressed as
 *   `shouldCreateUser: false`, and the plan's §2.7 flags losing it as the failure
 *   mode to avoid. In practice factor 1 has already proven the account exists;
 *   the check is here because this route must not depend on that for its safety.
 */
/** Only the three v2 staff roles may use the portal login; the session carries the v1 enum until Stage 2, so map it (R8). */
const isPortalStaff = (role: string): boolean => isStaffRole(toV2Role(role));

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for') || '127.0.0.1';
    await enforceRatelimit(`login-2fa:${ip}`);

    const formData = await request.formData();
    const email = (formData.get('email') as string)?.trim().toLowerCase();
    const token = (formData.get('token') as string)?.trim();

    if (!email || !token) {
      return NextResponse.json({ error: 'Email and verification code are required.' }, { status: 400 });
    }

    // Never create an account from this endpoint — see the header note.
    const existing = await findAuthUserByEmail(email);
    if (!existing) {
      return NextResponse.json(
        { error: 'That code is incorrect or has expired. Please try again.' },
        { status: 401 },
      );
    }

    let signedIn: Response;
    try {
      signedIn = await auth.api.signInEmailOTP({
        body: { email: existing.rawEmail, otp: token },
        asResponse: true,
      });
    } catch {
      return NextResponse.json(
        { error: 'That code is incorrect or has expired. Please try again.' },
        { status: 401 },
      );
    }
    if (!signedIn.ok) {
      return NextResponse.json(
        { error: 'That code is incorrect or has expired. Please try again.' },
        { status: 401 },
      );
    }

    // Re-verify eligibility now that a session exists.
    const profile = await prisma.profile.findUnique({
      where: { id: existing.id },
      select: { role: true, assignment_status: true },
    });
    if (!profile || !isPortalStaff(profile.role) || profile.assignment_status === 'revoked') {
      // Delete the session row rather than merely dropping its cookies: a
      // half-authorized state must not survive on the server.
      await revokeAllSessions(existing.id);
      return NextResponse.json({ error: 'This account is not permitted to access the portal.' }, { status: 403 });
    }

    const response = NextResponse.json({ success: true });
    signedIn.headers.getSetCookie().forEach((cookie) => response.headers.append('set-cookie', cookie));
    return response;
  } catch (err) {
    console.error('[/api/auth/verify-2fa] Unexpected error:', err);
    const message = err instanceof Error ? err.message : '';
    if (message.includes('Rate limit')) {
      return NextResponse.json({ error: message }, { status: 429 });
    }
    return NextResponse.json({ error: 'Internal server error. Please try again.' }, { status: 500 });
  }
}
