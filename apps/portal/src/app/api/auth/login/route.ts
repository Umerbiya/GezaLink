import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { enforceRatelimit } from '@kiraylink/api';
import { prisma } from '@kiraylink/database';

const PORTAL_ROLES = new Set(['super_admin', 'city_admin', 'subcity_admin']);

export async function POST(request: NextRequest) {
  try {
    // Basic IP rate limiting (no-op if Upstash isn't configured)
    const ip = request.headers.get('x-forwarded-for') || '127.0.0.1';
    await enforceRatelimit(`login:${ip}`);

    const formData = await request.formData();
    const email = formData.get('email') as string;
    const password = formData.get('password') as string;

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    // Collect cookies that Supabase wants to set so we can attach them to the response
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
      }
    );

    // ── Step 1: authenticate ────────────────────────────────────────────────
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (authError) {
      return NextResponse.json({ error: authError.message }, { status: 401 });
    }

    if (!authData.session) {
      return NextResponse.json({ error: 'No session returned. Please try again.' }, { status: 500 });
    }

    // ── Step 2: verify a portal profile exists ─────────────────────────────
    // This prevents a silent redirect loop:
    //   login succeeds → /dashboard → middleware/layout can't find profile → back to /auth/login
    // By catching it here we can show a clear, actionable error message.
    const profile = await prisma.profile.findUnique({
      where: { id: authData.user.id },
      select: { role: true },
    });

    if (!profile) {
      return NextResponse.json(
        {
          error:
            'No portal account found for this email address. ' +
            'If you believe this is an error, please contact your administrator.',
        },
        { status: 403 }
      );
    }

    // ── Step 3: verify portal-eligible role ────────────────────────────────
    if (!PORTAL_ROLES.has(profile.role)) {
      return NextResponse.json(
        {
          error: `Your account role (${profile.role}) does not have access to the portal. ` +
            `Only admins may sign in here.`,
        },
        { status: 403 }
      );
    }

    // ── Step 4: return success with session cookies ────────────────────────
    // The client will do a hard navigation to /dashboard.
    // The cookies MUST be on this response so the browser stores them before
    // the next request arrives at the middleware.
    const response = NextResponse.json({ success: true });
    collectedCookies.forEach(({ name, value, options }) => {
      response.cookies.set(name, value, options as Parameters<typeof response.cookies.set>[2]);
    });

    return response;
  } catch (err: any) {
    console.error('[/api/auth/login] Unexpected error:', err);
    if (err.message?.includes('Rate limit')) {
      return NextResponse.json({ error: err.message }, { status: 429 });
    }
    return NextResponse.json({ error: 'Internal server error. Please try again.' }, { status: 500 });
  }
}
