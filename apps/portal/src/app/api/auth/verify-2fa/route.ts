import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { enforceRatelimit, PORTAL_STAFF_ROLES } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';

/**
 * Portal login — factor 2 of 2 (pr.web-portal §6.7).
 *
 * Verifies the email OTP sent by /api/auth/login. A successful verify is what
 * establishes the session, so its cookies are attached to this response. We
 * re-check portal eligibility (defence-in-depth) before handing back success.
 */
const STAFF_ROLES = new Set<string>(PORTAL_STAFF_ROLES);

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

    // Collect the session cookies that a successful verifyOtp produces so they
    // ride back on this response (the browser must have them before it next hits
    // the middleware).
    const collectedCookies: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            collectedCookies.push(...cookiesToSet);
          },
        },
      },
    );

    const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
    if (error || !data.user || !data.session) {
      return NextResponse.json(
        { error: 'That code is incorrect or has expired. Please try again.' },
        { status: 401 },
      );
    }

    // Re-verify eligibility now that a session exists.
    const profile = await prisma.profile.findUnique({
      where: { id: data.user.id },
      select: { role: true, assignment_status: true },
    });
    if (!profile || !STAFF_ROLES.has(profile.role) || profile.assignment_status === 'revoked') {
      // Tear the just-minted session down rather than leave a half-authorized state.
      await supabase.auth.signOut();
      return NextResponse.json({ error: 'This account is not permitted to access the portal.' }, { status: 403 });
    }

    const response = NextResponse.json({ success: true });
    collectedCookies.forEach(({ name, value, options }) => {
      response.cookies.set(name, value, options as Parameters<typeof response.cookies.set>[2]);
    });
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
