import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { enforceRatelimit } from '@kiraylink/api';

export async function POST(request: NextRequest) {
  try {
    // Basic IP rate limiting
    const ip = request.headers.get('x-forwarded-for') || '127.0.0.1';
    await enforceRatelimit(`login:${ip}`);

    const formData = await request.formData();
    const email = formData.get('email') as string;
    const password = formData.get('password') as string;

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    // Collect cookies that Supabase wants to set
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
            // Collect rather than set immediately — we'll apply them to the response
            collectedCookies.push(...cookiesToSet);
          },
        },
      }
    );

    const { error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }

    // Build a JSON success response and attach the session cookies explicitly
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
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
  }
}
