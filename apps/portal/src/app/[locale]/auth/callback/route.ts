import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@Gezalink/api/auth';
import { prisma } from '@Gezalink/database';

/**
 * Tenant OAuth callback (Google). Exchanges the PKCE `code` for a session
 * (setting the auth cookies), ensures a tenant Profile exists — creating one
 * with phone=null if this is a first-time Google user — then redirects to the
 * preserved `next` path.
 *
 * Google users never see a follow-up "add phone" step; phone is optional at
 * the schema level and can be added later from the account settings page.
 * Distinct from the staff `mobile-callback` bridge.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ locale: string }> }) {
  const { locale } = await ctx.params;
  const url = request.nextUrl;
  const code = url.searchParams.get('code');
  const rawNext = url.searchParams.get('next');
  // Only accept a same-origin, locale-less path.
  const next = rawNext && /^\/(?!\/)/.test(rawNext) ? rawNext : '';

  const home = new URL(`/${locale}`, request.url);

  if (!code) {
    home.searchParams.set('auth_error', '1');
    return NextResponse.redirect(home);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    console.error('OAuth callback exchange error:', error);
    home.searchParams.set('auth_error', '1');
    return NextResponse.redirect(home);
  }

  const user = data.user;
  const dest = new URL(`/${locale}${next}`, request.url);

  try {
    const profile = await prisma.profile.findUnique({ where: { id: user.id } });
    if (!profile) {
      const fullName =
        (user.user_metadata?.full_name as string) ||
        (user.user_metadata?.name as string) ||
        'GezaLink user';
      await prisma.profile.create({
        data: {
          id: user.id,
          full_name: fullName,
          phone_number: user.phone || null,
          email: user.email?.toLowerCase() ?? null,
          role: 'tenant',
        },
      });
    } else if (user.email && !profile.email) {
      // Backfill email captured from Google onto an existing profile.
      await prisma.profile
        .update({ where: { id: user.id }, data: { email: user.email.toLowerCase() } })
        .catch(() => {});
    }
  } catch (err) {
    console.error('OAuth callback profile sync error:', err);
    // Non-fatal — session is set; account page will surface the issue.
  }

  return NextResponse.redirect(dest);
}
