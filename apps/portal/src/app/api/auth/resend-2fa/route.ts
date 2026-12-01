import { NextRequest, NextResponse } from 'next/server';
import { isStaffRole, toV2Role } from '@Gezalink/core-sdk/roles';
import { enforceRatelimit } from '@Gezalink/api/ratelimit';
import { auth } from '@Gezalink/api/auth-server';
import { findAuthUserByEmail } from '@Gezalink/auth/admin';
import { prisma } from '@Gezalink/database';

/**
 * Resend the factor-2 email code.
 *
 * New in Phase 2, and it exists to keep a guarantee the old client-side code got
 * for free. `/auth/verify-2fa`'s Resend button used to call
 * `supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })`
 * straight from the browser — safe, because that option told the *server* not to
 * create an account.
 *
 * Better Auth has no per-call equivalent (the `emailOTP` plugin's `disableSignUp`
 * is a single instance-wide flag, and it must stay false for marketplace
 * registration). Calling `authClient.emailOtp.sendVerificationOtp()` from the
 * browser would therefore expose an endpoint that creates an account for any
 * address typed into it. So the resend moves server-side, where the same
 * existence + staff-role gate the login route applies can be applied here.
 *
 * The response is intentionally uniform: it says "sent" whether or not anything
 * was sent, so this endpoint cannot be used to enumerate staff accounts.
 */
export const runtime = 'nodejs';

/** Only the three v2 staff roles may use the portal login; the session carries the v1 enum until Stage 2, so map it (R8). */
const isPortalStaff = (role: string): boolean => isStaffRole(toV2Role(role));

export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for') || '127.0.0.1';
    await enforceRatelimit(`login-2fa-resend:${ip}`);

    const formData = await request.formData();
    const email = (formData.get('email') as string)?.trim().toLowerCase();
    if (!email) {
      return NextResponse.json({ error: 'Email is required.' }, { status: 400 });
    }

    const user = await findAuthUserByEmail(email);
    if (user) {
      const profile = await prisma.profile.findUnique({
        where: { id: user.id },
        select: { role: true, assignment_status: true },
      });
      if (profile && isPortalStaff(profile.role) && profile.assignment_status !== 'revoked') {
        await auth.api.sendVerificationOTP({ body: { email: user.rawEmail, type: 'sign-in' } });
      }
    }

    // Same answer either way — see the header note.
    return NextResponse.json({ success: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('Rate limit')) {
      return NextResponse.json({ error: message }, { status: 429 });
    }
    console.error('[/api/auth/resend-2fa]', err);
    return NextResponse.json({ error: 'Could not resend the code. Please try again.' }, { status: 500 });
  }
}
