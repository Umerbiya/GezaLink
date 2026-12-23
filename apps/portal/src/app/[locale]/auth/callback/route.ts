import { NextRequest, NextResponse } from 'next/server';
import { NEUTRAL_DISPLAY_NAME, usableDisplayName } from '@Gezalink/auth';
import { headers } from 'next/headers';
import { auth } from '@Gezalink/api/auth-server';
import { prisma } from '@Gezalink/database';

/**
 * Tenant OAuth callback (Google). Ensures a tenant Profile exists — creating one
 * with phone=null if this is a first-time Google user — then redirects to the
 * preserved `next` path.
 *
 * Google users never see a follow-up "add phone" step; phone is optional at
 * the schema level and can be added later from the account settings page.
 * Distinct from the staff `mobile-callback` bridge.
 *
 * ---------------------------------------------------------------------------
 * Phase 2 changed what this route is (docs/api/migration-to-rest-api.md §2.7)
 * ---------------------------------------------------------------------------
 * It no longer performs the code exchange. `exchangeCodeForSession(code)` was
 * Supabase's PKCE step; Better Auth owns the provider round trip itself at
 * `/api/auth/callback/google`, which is the `redirect_uri` registered with
 * Google and where the session cookie is set. By the time control reaches this
 * route the user is already signed in, and the route's remaining job is the
 * profile reconciliation it always also did.
 *
 * Two consequences worth stating, because they are easy to get wrong:
 *
 * - **There is no `code` parameter any more, and requiring one would break the
 *   flow.** The old `if (!code) → auth_error` guard now has to be an
 *   `if (!session) → auth_error` guard, or a successful Google sign-in would
 *   bounce to the home page with an error.
 * - **Profile creation is doubly covered, deliberately.** Better Auth's
 *   `databaseHooks.user.create.after` already creates the Profile for any new
 *   user, including this one. This route keeps its own creation path as a
 *   backstop (the hook logs and swallows its failures, matching the old
 *   `handle_new_user()` trigger's `exception when others`), and keeps the email
 *   backfill, which the hook does not do for a pre-existing profile.
 */
export const runtime = 'nodejs';

export async function GET(request: NextRequest, ctx: { params: Promise<{ locale: string }> }) {
  const { locale } = await ctx.params;
  const url = request.nextUrl;
  const rawNext = url.searchParams.get('next');
  // Only accept a same-origin, locale-less path.
  const next = rawNext && /^\/(?!\/)/.test(rawNext) ? rawNext : '';

  const home = new URL(`/${locale}`, request.url);

  const session = await auth.api.getSession({ headers: await headers() }).catch((error) => {
    console.error('OAuth callback session read error:', error);
    return null;
  });

  if (!session?.user) {
    // Either the provider round trip failed or the user reached this URL
    // directly. Same outcome as the old failed code exchange.
    home.searchParams.set('auth_error', '1');
    return NextResponse.redirect(home);
  }

  const user = session.user as {
    id: string;
    email?: string | null;
    name?: string | null;
    phoneNumber?: string | null;
  };
  const dest = new URL(`/${locale}${next}`, request.url);

  try {
    const profile = await prisma.profile.findUnique({ where: { id: user.id } });
    if (!profile) {
      // Google's profile name arrives as `user.name` rather than inside a
      // `user_metadata` JSON blob, so the two-key coalesce the old code did
      // (`full_name` then `name`) collapses to one field.
      await prisma.profile.create({
        data: {
          id: user.id,
          full_name: usableDisplayName(user.name) ?? NEUTRAL_DISPLAY_NAME,
          phone_number: user.phoneNumber || null,
          email: user.email?.toLowerCase() ?? null,
          role: 'user',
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
