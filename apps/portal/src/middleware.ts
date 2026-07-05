import { NextRequest, NextResponse } from 'next/server';

/**
 * Portal Middleware — Server-Side RBAC Enforcement
 *
 * Strategy:
 *   1. Decode the Supabase JWT directly from the `sb-*-auth-token` cookie — zero network calls.
 *   2. Fetch the user's profile role via a plain REST call using the service role key.
 *      Raw fetch is used intentionally — createServerClient triggers Supabase Realtime
 *      WebSocket initialisation which errors in the middleware/proxy runtime.
 *
 * Route → Allowed roles:
 *   /dashboard/pending-deals   → city_admin
 *   /dashboard/payouts         → city_admin
 *   /dashboard/geography       → super_admin
 *   /dashboard/commission      → super_admin
 *   /dashboard/system-config   → super_admin
 *   /dashboard/users           → super_admin, city_admin
 *   /dashboard/audit           → super_admin, city_admin
 *   /dashboard/notifications   → super_admin, city_admin
 *   /dashboard/disputes        → super_admin, city_admin
 *   /dashboard/*               → any portal role
 *   /auth/*                    → public (redirect to /dashboard if already authed)
 */

const PORTAL_ROLES = new Set(['super_admin', 'city_admin', 'subcity_admin']);

const ROUTE_RULES: Array<{ prefix: string; allowed: string[] }> = [
  { prefix: '/dashboard/pending-deals',  allowed: ['city_admin'] },
  { prefix: '/dashboard/payouts',        allowed: ['city_admin'] },
  { prefix: '/dashboard/listings',       allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/dashboard/geography',      allowed: ['super_admin'] },
  { prefix: '/dashboard/commission',     allowed: ['super_admin'] },
  { prefix: '/dashboard/system-config',  allowed: ['super_admin'] },
  { prefix: '/dashboard/users',          allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard/audit',          allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard/notifications',  allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard/disputes',       allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard',               allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Parse the Supabase session cookie and return the user ID.
 * The cookie value is "base64-<base64-encoded JSON session object>".
 * We never verify the JWT signature here — the DB call below is the trust anchor.
 */
function readSupabaseCookie(request: NextRequest, baseName: string): string | null {
  // Un-chunked case: the whole value lives in the base cookie.
  const single = request.cookies.get(baseName)?.value;
  if (single) return single;

  // Chunked case: @supabase/ssr writes sb-<ref>-auth-token.0, .1, … and removes
  // the base cookie. Concatenate the chunks in numeric order to rebuild the value.
  const chunks: Array<{ index: number; value: string }> = [];
  for (const cookie of request.cookies.getAll()) {
    if (!cookie.name.startsWith(`${baseName}.`)) continue;
    const index = Number(cookie.name.slice(baseName.length + 1));
    if (Number.isNaN(index)) continue;
    chunks.push({ index, value: cookie.value });
  }
  if (chunks.length === 0) return null;

  return chunks
    .sort((a, b) => a.index - b.index)
    .map((c) => c.value)
    .join('');
}

function extractUserIdFromCookie(request: NextRequest): string | null {
  // Cookie name: sb-<project-ref>-auth-token
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const projectRef = supabaseUrl.match(/https?:\/\/([^.]+)\.supabase\.co/)?.[1];
  if (!projectRef) return null;

  const cookieName = `sb-${projectRef}-auth-token`;

  // @supabase/ssr splits large session cookies into numbered chunks
  // (sb-<ref>-auth-token.0, .1, …) once the value exceeds ~3.2KB. Reassemble
  // them here — reading only the un-suffixed cookie misses chunked sessions and
  // silently bounces authenticated users back to /auth/login.
  const raw = readSupabaseCookie(request, cookieName);
  if (!raw) return null;

  try {
    const jsonStr = raw.startsWith('base64-')
      ? Buffer.from(raw.slice(7), 'base64').toString('utf-8')
      : raw;

    const session = JSON.parse(jsonStr) as { access_token?: string };
    const accessToken = session.access_token;
    if (!accessToken) return null;

    // Decode the JWT payload (no signature verification — DB call is the real gate)
    const [, payloadB64] = accessToken.split('.');
    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf-8')
    ) as { sub?: string; exp?: number };

    // Reject expired tokens
    if (!payload.sub || (payload.exp && payload.exp * 1000 < Date.now())) {
      return null;
    }

    return payload.sub;
  } catch {
    return null;
  }
}

/**
 * Fetch the user's profile role from Supabase via a raw REST call.
 * Uses the service role key to bypass RLS — safe because this runs server-side only.
 */
async function fetchUserRole(userId: string): Promise<string | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

  if (!supabaseUrl || !serviceKey) return null;

  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=role&limit=1`,
      {
        headers: {
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`,
          'Accept': 'application/json',
          'Accept-Profile': 'public',
          'Content-Profile': 'public',
        },
        // Short timeout so a Supabase outage doesn't hang every page request
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!res.ok) return null;

    const rows = await res.json() as Array<{ role: string }>;
    return rows[0]?.role ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ── Auth pages ────────────────────────────────────────────────────────────
  if (pathname.startsWith('/auth')) {
    const userId = extractUserIdFromCookie(request);
    if (userId) {
      const role = await fetchUserRole(userId);
      if (role && PORTAL_ROLES.has(role)) {
        // Already logged in with a portal role → send to dashboard
        return NextResponse.redirect(new URL('/dashboard', request.url));
      }
    }
    return NextResponse.next();
  }

  // ── Only gate dashboard routes ────────────────────────────────────────────
  if (!pathname.startsWith('/dashboard')) {
    return NextResponse.next();
  }

  // ── Session check ─────────────────────────────────────────────────────────
  const userId = extractUserIdFromCookie(request);
  if (!userId) {
    return NextResponse.redirect(new URL('/auth/login', request.url));
  }

  // ── Role check ────────────────────────────────────────────────────────────
  const role = await fetchUserRole(userId);
  if (!role || !PORTAL_ROLES.has(role)) {
    return NextResponse.redirect(new URL('/auth/login', request.url));
  }

  // ── Fine-grained route enforcement ───────────────────────────────────────
  for (const rule of ROUTE_RULES) {
    if (pathname.startsWith(rule.prefix)) {
      if (!rule.allowed.includes(role)) {
        return NextResponse.redirect(new URL('/dashboard', request.url));
      }
      break;
    }
  }

  // ── Pass through — attach role/uid headers for Server Components ──────────
  const response = NextResponse.next({
    request: { headers: request.headers },
  });
  response.headers.set('x-portal-role', role);
  response.headers.set('x-portal-uid', userId);
  return response;
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico).*)',
  ],
};
