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

// Roles allowed to sign in to the portal (pr.web-portal §0.1). Mirror of
// PORTAL_STAFF_ROLES in @Gezalink/api/types — duplicated here as a literal
// because the Edge middleware bundle must stay dependency-free.
const PORTAL_ROLES = new Set([
  'super_admin',
  'city_admin',
  'city_finance',
  'call_center_agent',
  'subcity_admin',
]);

const ALL_STAFF = ['super_admin', 'city_admin', 'city_finance', 'call_center_agent', 'subcity_admin'];

const ROUTE_RULES: Array<{ prefix: string; allowed: string[] }> = [
  // Settlement moved to City Finance (§5.7); the legacy city_admin pages are
  // deprecated — restricted to city_finance + super_admin.
  { prefix: '/dashboard/pending-deals',  allowed: ['super_admin', 'city_finance'] },
  { prefix: '/dashboard/payouts',        allowed: ['super_admin', 'city_finance'] },
  { prefix: '/dashboard/listings',       allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/dashboard/geography',      allowed: ['super_admin'] },
  // City Admins may propose commission overrides (§2.10); Super Admin reviews.
  // Must precede the super-admin-only /dashboard/commission rule (first match wins).
  { prefix: '/dashboard/commission/proposals', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard/commission',     allowed: ['super_admin'] },
  { prefix: '/dashboard/system-config',  allowed: ['super_admin'] },
  { prefix: '/dashboard/users',          allowed: ['super_admin', 'city_admin'] },
  { prefix: '/dashboard/audit',          allowed: ['super_admin', 'city_admin'] },
  // pr.web-portal §5.6: City Finance owns financial reports.
  { prefix: '/dashboard/reports',        allowed: ['super_admin', 'city_admin', 'city_finance'] },
  // Notification centre is universal to all portal staff.
  { prefix: '/dashboard/notifications',  allowed: ALL_STAFF },
  { prefix: '/dashboard/disputes',       allowed: ['super_admin', 'city_admin'] },
  // Managed-marketplace portals (screens land in later phases; roles admitted now).
  // pr.web-portal §2.8, §5.5–§5.7: verification / adjustment / reconciliation are
  // City-Finance-only actions — City Admin sees oversight elsewhere but is not
  // permitted here. These must precede the generic /dashboard/finance rule.
  { prefix: '/dashboard/finance/verifications',   allowed: ['super_admin', 'city_finance'] },
  { prefix: '/dashboard/finance/adjustments',     allowed: ['super_admin', 'city_finance'] },
  { prefix: '/dashboard/finance/reconciliation',  allowed: ['super_admin', 'city_finance'] },
  { prefix: '/dashboard/finance',        allowed: ['super_admin', 'city_admin', 'city_finance', 'subcity_admin'] },
  { prefix: '/dashboard/call-center',    allowed: ['super_admin', 'call_center_agent'] },
  // Field scheduling calendar (City Admin can oversee across subcities and be
  // scheduled on behalf of a blocked SubCity Admin).
  { prefix: '/dashboard/schedule',       allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/dashboard',                allowed: ALL_STAFF },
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

interface PortalAccess {
  role: string;
  /** active | blocked | revoked — the auth-gate mirror on profiles (§0.1). */
  status: string;
}

/**
 * Fetch the user's role + assignment status from Supabase via a raw REST call.
 * Uses the service role key to bypass RLS — safe because this runs server-side only.
 */
async function fetchUserAccess(userId: string): Promise<PortalAccess | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

  if (!supabaseUrl || !serviceKey) return null;

  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=role,assignment_status&limit=1`,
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

    const rows = await res.json() as Array<{ role: string; assignment_status: string }>;
    const row = rows[0];
    if (!row?.role) return null;
    return { role: row.role, status: row.assignment_status ?? 'active' };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ── Auth pages ────────────────────────────────────────────────────────────
  if (pathname.startsWith('/auth')) {
    const userId = extractUserIdFromCookie(request);
    const hasError = request.nextUrl.searchParams.has('error');
    if (userId && !hasError) {
      const access = await fetchUserAccess(userId);
      // Only auto-bounce ACTIVE/BLOCKED staff into the dashboard. A revoked user
      // must be allowed to sit on /auth/login (they can no longer enter — §1.5).
      if (access && PORTAL_ROLES.has(access.role) && access.status !== 'revoked') {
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
  const access = await fetchUserAccess(userId);
  if (!access || !PORTAL_ROLES.has(access.role)) {
    return NextResponse.redirect(new URL('/auth/login', request.url));
  }

  // ── Revoked → terminal: no portal access at all (§0.1, §1.5) ──────────────
  if (access.status === 'revoked') {
    const url = new URL('/auth/login', request.url);
    url.searchParams.set('error', 'revoked');
    return NextResponse.redirect(url);
  }

  // ── Fine-grained route enforcement ───────────────────────────────────────
  for (const rule of ROUTE_RULES) {
    if (pathname.startsWith(rule.prefix)) {
      if (!rule.allowed.includes(access.role)) {
        return NextResponse.redirect(new URL('/dashboard', request.url));
      }
      break;
    }
  }

  // ── Pass through — attach role/uid/status headers for Server Components ────
  // BLOCKED users pass here (read-only): the layout renders a persistent banner
  // and write server actions reject via assertActiveAssignment().
  const response = NextResponse.next({
    request: { headers: request.headers },
  });
  response.headers.set('x-portal-role', access.role);
  response.headers.set('x-portal-uid', userId);
  response.headers.set('x-portal-status', access.status);
  return response;
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico).*)',
  ],
};
