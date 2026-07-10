import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { enforceRatelimit, PORTAL_STAFF_ROLES } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';

/**
 * Portal login — factor 1 of 2 (pr.web-portal §6.7).
 *
 * The password is verified here but DOES NOT grant a session. Instead we send a
 * one-time code to the account email and hand the client off to /auth/verify-2fa,
 * where verifying the code (factor 2) is what actually establishes the session.
 * This keeps a stolen password alone insufficient to enter the portal.
 *
 * Backend config (not app code): enable Email OTP in Supabase Auth and include
 * {{ .Token }} in the "Magic Link"/OTP email template so a 6-digit code is sent.
 */
const STAFF_ROLES = new Set<string>(PORTAL_STAFF_ROLES);

export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for') || '127.0.0.1';
    await enforceRatelimit(`login:${ip}`);

    const formData = await request.formData();
    const email = (formData.get('email') as string)?.trim().toLowerCase();
    const password = formData.get('password') as string;

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    // ── Factor 1: verify the password ───────────
    // A no-op cookie adapter means a successful signInWithPassword validates the
    // credential without writing session cookies — the browser stays signed out
    // until the email OTP is verified.
    // BYPASS: If NEXT_PUBLIC_BYPASS_OTP is true, we collect cookies and fully log the user in.
    const isBypass = process.env.NEXT_PUBLIC_BYPASS_OTP === 'true';
    const collectedCookies: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];

    const verifier = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { 
        cookies: isBypass ? {
          getAll() { return request.cookies.getAll(); },
          setAll(cookiesToSet) { collectedCookies.push(...cookiesToSet); }
        } : { getAll: () => [], setAll: () => {} } 
      },
    );

    const { data: authData, error: authError } = await verifier.auth.signInWithPassword({
      email,
      password,
    });
    if (authError || !authData.user) {
      return NextResponse.json({ error: authError?.message ?? 'Invalid login credentials.' }, { status: 401 });
    }

    // ── Portal eligibility: profile exists, staff role, not revoked ─────────
    const profile = await prisma.profile.findUnique({
      where: { id: authData.user.id },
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

    // ── Bypass Check ────────────────────────────────────────────────────────
    if (isBypass) {
      const response = NextResponse.json({ needs2fa: false });
      collectedCookies.forEach(({ name, value, options }) => {
        response.cookies.set(name, value, options as Parameters<typeof response.cookies.set>[2]);
      });
      return response;
    }

    // ── Factor 2 dispatch: email the one-time code ──────────────────────────
    const { error: otpError } = await verifier.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });
    if (otpError) {
      // We log the error here so you can see if it's a rate limit in your Vercel logs
      console.error('[/api/auth/login] Supabase OTP error:', otpError);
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
