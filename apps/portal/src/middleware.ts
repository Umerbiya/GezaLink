import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Portal Middleware — Server-Side RBAC Enforcement
 *
 * Enforces that every /dashboard route is only accessible by the correct roles.
 * UI hiding alone is never sufficient (spec §1 RBAC enforcement — non-negotiable).
 *
 * Route → Allowed roles mapping:
 *   /dashboard/pending-deals   → city_admin only
 *   /dashboard/payouts         → city_admin only
 *   /dashboard/geography       → super_admin only
 *   /dashboard/commission      → super_admin only
 *   /dashboard/users           → super_admin, city_admin
 *   /dashboard/audit           → super_admin, city_admin
 *   /dashboard/notifications   → super_admin, city_admin
 *   /dashboard/*               → super_admin, city_admin, subcity_admin (any portal role)
 *   /auth/*                    → public
 */

// Role hierarchy — roles listed here can access the portal at all
const PORTAL_ROLES = new Set(['super_admin', 'city_admin', 'subcity_admin']);

// Fine-grained route rules (first match wins)
const ROUTE_RULES: Array<{ prefix: string; allowed: string[] }> = [
  // Financial clearinghouse — City Admin only
  { prefix: '/dashboard/pending-deals', allowed: ['city_admin'] },
  { prefix: '/dashboard/payouts', allowed: ['city_admin'] },

  // Deal closure — SubCity Admin only (UI enforced; server guard here)
  { prefix: '/dashboard/listings', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },

  // Super Admin only
  { prefix: '/dashboard/geography', allowed: ['super_admin'] },
  { prefix: '/dashboard/commission', allowed: ['super_admin'] },
  { prefix: '/dashboard/system-config', allowed: ['super_admin'] },

  // City Admin + Super Admin
  { prefix: '/dashboard/users', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard/audit', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard/notifications', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard/disputes', allowed: ['super_admin', 'city_admin'] },

  // Any portal role
  { prefix: '/dashboard', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ── Auth pages: redirect already-authenticated portal users to dashboard ──
  if (pathname.startsWith('/auth')) {
    // Fast path: only check session if there are Supabase cookies present.
    // This avoids a network call on every page load for unauthenticated users.
    const hasSbCookie = request.cookies.getAll().some((c) => c.name.startsWith('sb-'));

    if (hasSbCookie) {
      const tempResponse = NextResponse.next({ request: { headers: request.headers } });
      const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
          cookies: {
            getAll() { return request.cookies.getAll(); },
            setAll(cookiesToSet) {
              cookiesToSet.forEach(({ name, value, options }) =>
                tempResponse.cookies.set(name, value, options)
              );
            },
          },
        }
      );

      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        // Check role before redirecting to avoid sending non-portal users to dashboard
        const { data: profile } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', user.id)
          .single();

        if (profile && PORTAL_ROLES.has(profile.role)) {
          return NextResponse.redirect(new URL('/dashboard', request.url));
        }
      }
    }

    return NextResponse.next();
  }

  // Only protect dashboard routes
  if (!pathname.startsWith('/dashboard')) {
    return NextResponse.next();
  }


  const response = NextResponse.next({
    request: { headers: request.headers },
  });

  // Build a Supabase client that reads auth cookies from the request
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  // Validate the session
  const {
    data: { user },
    error: sessionError,
  } = await supabase.auth.getUser();

  if (sessionError || !user) {
    return NextResponse.redirect(new URL('/auth/login', request.url));
  }

  // Fetch the profile role from the database via Supabase RPC or raw query
  // We use a direct Supabase query here because importing Prisma in middleware
  // would execute the ORM in the Edge runtime (unsupported).
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();

  if (profileError || !profile) {
    // No profile → treat as unauthenticated
    return NextResponse.redirect(new URL('/auth/login', request.url));
  }

  const role: string = profile.role;

  // Not a portal role at all → login
  if (!PORTAL_ROLES.has(role)) {
    return NextResponse.redirect(new URL('/auth/login', request.url));
  }

  // Check fine-grained route access
  for (const rule of ROUTE_RULES) {
    if (pathname.startsWith(rule.prefix)) {
      if (!rule.allowed.includes(role)) {
        // Redirect to their own dashboard home — not login — for clarity
        return NextResponse.redirect(new URL('/dashboard', request.url));
      }
      break; // first match wins
    }
  }

  // Attach role to a header so Server Components can read it without re-fetching
  response.headers.set('x-portal-role', role);
  response.headers.set('x-portal-uid', user.id);

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api (API routes)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico
     */
    '/((?!api|_next/static|_next/image|favicon.ico).*)',
  ],
};
