/**
 * The authoritative session→role lookup the middleware falls back to.
 *
 * Replaces the middleware's old service-role `fetch` to the Supabase REST API.
 * It exists because the middleware's fast path — reading Better Auth's signed
 * cookie cache — can legitimately come up empty in three cases, none of which
 * means "signed out":
 *
 *   1. the cache has aged out past its 5-minute max age;
 *   2. the session predates `portalRole` being stamped on it;
 *   3. cookie-cache decoding failed for any other reason.
 *
 * Treating those as signed-out would bounce a working admin to the login page
 * every five minutes; treating them as allowed would be an authorization hole.
 * So the middleware asks here instead, and this route answers from the two
 * sources that cannot be stale: the session row and `profiles`.
 *
 * Two properties that make this safe to expose:
 *
 * - **It authenticates the caller, not the caller's claim.** The user id comes
 *   from `auth.api.getSession()` over the request's own cookies; there is no
 *   parameter to tamper with, and asking about someone else is not expressible.
 *   The old REST lookup, by contrast, sent `SUPABASE_SERVICE_ROLE_KEY` as a
 *   bearer token from the middleware on every admin page view.
 * - **It leaks nothing a signed-in user does not already know.** Role and
 *   assignment status are shown to that user throughout the admin UI.
 *
 * It also refreshes the session's stamped claims when they have drifted from
 * `profiles`, so the next request takes the fast path again with correct values
 * rather than coming back here forever.
 */

import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { auth } from '@Gezalink/api/auth-server';
import { syncSessionClaims } from '@Gezalink/auth/admin';
import { prisma } from '@Gezalink/database';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user?.id) {
      return NextResponse.json({ userId: null, role: null, status: null }, { status: 401 });
    }

    const profile = await prisma.profile.findUnique({
      where: { id: session.user.id },
      select: { role: true, assignment_status: true },
    });
    if (!profile) {
      // A session with no profile is not staff. Fail closed — the middleware
      // treats a missing role as "redirect to login".
      return NextResponse.json({ userId: session.user.id, role: null, status: null }, { status: 200 });
    }

    // Best-effort: re-stamp the session so subsequent requests hit the cookie
    // cache instead of this route. Never allowed to fail the response — the
    // answer above is already correct.
    const stamped = session.session as { portalRole?: string | null; assignmentStatus?: string | null };
    if (stamped?.portalRole !== profile.role || stamped?.assignmentStatus !== profile.assignment_status) {
      void syncSessionClaims(session.user.id).catch(() => undefined);
    }

    return NextResponse.json(
      { userId: session.user.id, role: profile.role, status: profile.assignment_status },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[/api/auth/session-context]', error);
    // The middleware reads a non-200 as "cannot establish access" and redirects
    // to login, which is the fail-closed direction.
    return NextResponse.json({ userId: null, role: null, status: null }, { status: 500 });
  }
}
