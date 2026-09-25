import { NextRequest, NextResponse } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { routing } from '@/i18n/routing';

/**
 * Unified Proxy — locale routing (public + admin) + admin RBAC.
 *
 * Composition:
 *   1. next-intl `createMiddleware` owns locale detection, prefixing and the
 *      NEXT_LOCALE cookie for every route. Un-prefixed paths (including
 *      server-side `redirect('/admin')` targets) are redirected to add the
 *      active locale — so redirect call sites stay locale-agnostic.
 *   2. Public marketplace paths (`/`, `/listings`, `/map`, `/company/*`, …)
 *      are handled by i18n alone — NO role lookup, keeping guest page views
 *      free of a network round-trip.
 *   3. Admin paths (`/{locale}/admin/*`) additionally enforce RBAC using the
 *      existing zero-network cookie decode + a single service-role REST lookup.
 *
 * Route → Allowed roles (locale-stripped):
 *   /admin/payouts        → super_admin, city_finance
 *   /admin/geography      → super_admin
 *   /admin/commission     → super_admin
 *   /admin/system-config  → super_admin
 *   /admin/users          → super_admin, city_admin
 *   /admin/*              → any portal staff role
 *   /auth/*               → public (authed staff bounce to /{locale}/admin)
 */

const handleI18n = createMiddleware(routing);

// Roles allowed to sign in to the portal (pr.web-portal §0.1). Mirror of
// PORTAL_STAFF_ROLES in @Gezalink/api/types — kept as a literal so the proxy
// bundle stays dependency-free.
const PORTAL_ROLES = new Set([
  'super_admin',
  'city_admin',
  'city_finance',
  'call_center_agent',
  'advisor',
  'subcity_admin',
]);

// The baseline every signed-in staff role gets (dashboard, notifications,
// settings, and any /admin/* route with no more specific rule). `advisor` sits
// here at the same tier as call_center_agent: their one dedicated surface is
// /admin/call-center/offers below, and everything else they can reach is gated
// at the action layer, which denies by role.
const ALL_STAFF = ['super_admin', 'city_admin', 'city_finance', 'call_center_agent', 'advisor', 'subcity_admin'];

// Prefixes are matched against the LOCALE-STRIPPED path (e.g. `/admin/users`).
const ROUTE_RULES: Array<{ prefix: string; allowed: string[] }> = [
  { prefix: '/admin/payouts',        allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/listings',       allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/geography',      allowed: ['super_admin'] },
  // City Admins may propose commission overrides (§2.10); Super Admin reviews.
  // Must precede the super-admin-only /admin/commission rule (first match wins).
  { prefix: '/admin/commission/proposals', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/commission',     allowed: ['super_admin'] },
  { prefix: '/admin/agreement-codes', allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/reservation-conflicts', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/system-config',  allowed: ['super_admin'] },
  // The tenant directory stays admin-only — it must precede the /admin/users rule
  // below, which now also admits subcity_admin (first match wins).
  { prefix: '/admin/users/tenants',  allowed: ['super_admin', 'city_admin'] },
  // SubCity Admins provision and discipline advisors in their own sub-city
  // (docs/advisor-role-implementation-plan.md §7.2). Advisor management is folded
  // into the shared staff screen rather than a dedicated route, so the grant has
  // to cover /admin/users/administrative AND the /admin/users/{profileId} detail
  // page. It is deliberately NOT a blanket grant: the tenant directory is carved
  // out above, and every by-id action re-checks the target via
  // ensureTargetInScope() in packages/api/src/users.ts — a subcity_admin only
  // ever reads or writes advisors in their own sub-city.
  { prefix: '/admin/users',          allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin/audit',          allowed: ['super_admin', 'city_admin'] },
  // Phase 7 (call center) — agents get their OWN self-scoped numbers
  // (getCallCenterReport), never the team comparison. Must precede the
  // generic /admin/reports rule below — first match wins. Self-scoping
  // itself is enforced in getCallCenterReport, not here.
  { prefix: '/admin/reports/call-center', allowed: ['super_admin', 'city_admin', 'city_finance', 'call_center_agent'] },
  { prefix: '/admin/reports',        allowed: ['super_admin', 'city_admin', 'city_finance'] },
  { prefix: '/admin/notifications',  allowed: ALL_STAFF },
  { prefix: '/admin/disputes',       allowed: ['super_admin', 'city_admin'] },
  { prefix: '/admin/listing-reports', allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  // City-Finance-only actions — must precede the generic /admin/finance rule.
  { prefix: '/admin/finance/verifications',   allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance/adjustments',     allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance/reconciliation',  allowed: ['super_admin', 'city_finance'] },
  { prefix: '/admin/finance',        allowed: ['super_admin', 'city_admin', 'city_finance', 'subcity_admin'] },
  // The advisor offer queue is the one call-center surface that is NOT
  // call-center intake work: advisors own it, and City/SubCity Admins read it to
  // oversee the advisors they provision and discipline (advisor-role plan §5).
  // Must precede the generic /admin/call-center rule — first match wins — so the
  // rest of that tree (pending attempts, ghost queue, lister verification) stays
  // agents-only. Write actions inside the page are separately gated to the
  // assigned advisor in packages/api/src/offers.ts.
  { prefix: '/admin/call-center/offers', allowed: ['super_admin', 'call_center_agent', 'advisor', 'city_admin', 'subcity_admin'] },
  // The customer directory + 360 view — one customer's cases ACROSS listings, and
  // (Phase 1 of docs/callcenter/sep_25_implementationplan.md §3.1) the lookup that
  // finds them in the first place. Like the offer queue above it must precede the
  // generic /admin/call-center rule so the rest of that tree stays agents-only,
  // and it admits `advisor` because the advisor owns the customer relationship
  // these screens are about. City/SubCity admins are deliberately excluded: they
  // carry customer contact details and their oversight need is already served by
  // /admin/leads. Row-level city scoping for agents is enforced in
  // getCustomerCaseSummary and searchCustomers, not here — and taking a find-me
  // brief from the directory is separately gated to call-center roles inside
  // createFindMeBrief, so an advisor reads it but files nothing.
  { prefix: '/admin/call-center/customers', allowed: ['super_admin', 'call_center_agent', 'advisor'] },
  // Interaction history (Phase 6 of docs/callcenter/sep_25_implementationplan.md
  // §5 Phase 6). Same admission as /customers and for the same reason — an
  // advisor reads their own case history here too — so it must precede the
  // generic /admin/call-center rule below. /admin/call-center/tasks is
  // deliberately NOT listed here: it is agent-and-super_admin only, which is
  // exactly what the generic rule already grants (§8.2 0.6 of the plan).
  { prefix: '/admin/call-center/interactions', allowed: ['super_admin', 'call_center_agent', 'advisor'] },
  // Phase 7 (call center) — team-level working hours, super_admin only
  // (§8.2 0.6: "an agent editing the team's SLA-adjacent settings is not the
  // intent"). Must precede the generic /admin/call-center rule below.
  { prefix: '/admin/call-center/settings', allowed: ['super_admin'] },
  { prefix: '/admin/call-center',    allowed: ['super_admin', 'call_center_agent'] },
  { prefix: '/admin/schedule',       allowed: ['super_admin', 'city_admin', 'subcity_admin'] },
  // The advisor workspace (docs/advisor/sep_25_implementationplan.md §1). Mounted
  // under /admin rather than a top-level /advisor tree so the existing admin
  // shell, blocked-user banner, and RBAC pass all keep working for one more
  // role. City/SubCity Admins are admitted READ-ONLY — they provision and
  // discipline the advisors in their own scope, mirroring the oversight posture
  // ADVISOR_QUEUE_ROLES already gives them in getAdvisorOfferQueue — never a
  // write; every write action inside this tree keeps its own narrower gate.
  { prefix: '/admin/advisor',        allowed: ['super_admin', 'advisor', 'city_admin', 'subcity_admin'] },
  { prefix: '/admin',                allowed: ALL_STAFF },
];

// ---------------------------------------------------------------------------
// Locale helpers
// ---------------------------------------------------------------------------

/** Split `/{locale}/rest` into the active locale + the locale-stripped path. */
function splitLocale(pathname: string): { locale: string; rest: string } {
  const segments = pathname.split('/'); // ['', 'en', 'admin', ...]
  const maybeLocale = segments[1];
  const hasLocale = (routing.locales as readonly string[]).includes(maybeLocale);
  if (!hasLocale) {
    return { locale: routing.defaultLocale, rest: pathname };
  }
  const rest = '/' + segments.slice(2).join('/');
  return { locale: maybeLocale, rest: rest === '/' ? '/' : rest };
}

// ---------------------------------------------------------------------------
// Supabase session helpers (zero network — decode the auth cookie)
// ---------------------------------------------------------------------------

function readSupabaseCookie(request: NextRequest, baseName: string): string | null {
  const single = request.cookies.get(baseName)?.value;
  if (single) return single;

  // @supabase/ssr chunks large session cookies into sb-<ref>-auth-token.0, .1, …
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
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const projectRef = supabaseUrl.match(/https?:\/\/([^.]+)\.supabase\.co/)?.[1];
  if (!projectRef) return null;

  const cookieName = `sb-${projectRef}-auth-token`;
  const raw = readSupabaseCookie(request, cookieName);
  if (!raw) return null;

  try {
    const jsonStr = raw.startsWith('base64-')
      ? Buffer.from(raw.slice(7), 'base64').toString('utf-8')
      : raw;

    const session = JSON.parse(jsonStr) as { access_token?: string };
    const accessToken = session.access_token;
    if (!accessToken) return null;

    const [, payloadB64] = accessToken.split('.');
    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf-8'),
    ) as { sub?: string; exp?: number };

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

async function fetchUserAccess(userId: string): Promise<PortalAccess | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!supabaseUrl || !serviceKey) return null;

  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=role,assignment_status&limit=1`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Accept: 'application/json',
          'Accept-Profile': 'public',
          'Content-Profile': 'public',
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ role: string; assignment_status: string }>;
    const row = rows[0];
    if (!row?.role) return null;
    return { role: row.role, status: row.assignment_status ?? 'active' };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Proxy
// ---------------------------------------------------------------------------

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const { locale, rest } = splitLocale(pathname);

  const loginUrl = (error?: string) => {
    const url = new URL(`/${locale}/auth/login`, request.url);
    if (error) url.searchParams.set('error', error);
    return url;
  };

  // ── Admin surface: enforce RBAC, then hand off to i18n routing ────────────
  if (rest === '/admin' || rest.startsWith('/admin/')) {
    const userId = extractUserIdFromCookie(request);
    if (!userId) {
      return NextResponse.redirect(loginUrl());
    }

    const access = await fetchUserAccess(userId);
    if (!access || !PORTAL_ROLES.has(access.role)) {
      return NextResponse.redirect(loginUrl());
    }

    // Revoked → terminal: no portal access at all (§0.1, §1.5).
    if (access.status === 'revoked') {
      return NextResponse.redirect(loginUrl('revoked'));
    }

    // Fine-grained route enforcement on the locale-stripped path.
    for (const rule of ROUTE_RULES) {
      if (rest.startsWith(rule.prefix)) {
        if (!rule.allowed.includes(access.role)) {
          return NextResponse.redirect(new URL(`/${locale}/admin`, request.url));
        }
        break;
      }
    }

    // BLOCKED users pass (read-only): the layout renders a banner and write
    // actions reject via assertActiveAssignment(). Let i18n produce the
    // response (locale cookie/prefix) and attach the access headers.
    const response = handleI18n(request);
    response.headers.set('x-portal-role', access.role);
    response.headers.set('x-portal-uid', userId);
    response.headers.set('x-portal-status', access.status);
    return response;
  }

  // ── Auth pages: bounce already-authed staff into the admin home ───────────
  if (rest === '/auth' || rest.startsWith('/auth/')) {
    const userId = extractUserIdFromCookie(request);
    const hasError = request.nextUrl.searchParams.has('error');
    if (userId && !hasError) {
      const access = await fetchUserAccess(userId);
      if (access && PORTAL_ROLES.has(access.role) && access.status !== 'revoked') {
        return NextResponse.redirect(new URL(`/${locale}/admin`, request.url));
      }
    }
    return handleI18n(request);
  }

  // ── Authenticated tenant surfaces (/account, /owner, /offers, /appointments, /notifications) ─
  // Cheap cookie presence check only — role / is_owner is enforced at the page
  // level. No service-role lookup here so guest marketplace stays lookup-free.
  if (
    rest === '/account' ||
    rest.startsWith('/account/') ||
    rest === '/owner' ||
    rest.startsWith('/owner/') ||
    rest === '/offers' ||
    rest.startsWith('/offers/') ||
    rest === '/appointments' ||
    rest.startsWith('/appointments/') ||
    rest === '/notifications'
  ) {
    const userId = extractUserIdFromCookie(request);
    if (!userId) {
      const url = new URL(`/${locale}`, request.url);
      url.searchParams.set('signin', '1');
      // Preserve the intended destination (locale-less path + query) so the
      // client can land the user there after the modal auth succeeds. Consumed
      // by AuthIntentOpener; validated to be a same-origin path on the client.
      url.searchParams.set('redirect', `${rest}${request.nextUrl.search}`);
      return NextResponse.redirect(url);
    }
    return handleI18n(request);
  }

  // ── Public marketplace: i18n only, no role lookup ─────────────────────────
  return handleI18n(request);
}

export const config = {
  // Run on everything except API routes, Next internals, and files with an
  // extension (favicon, sw.js, images, sitemap/robots come later via metadata
  // routes which are excluded by the dot rule).
  matcher: ['/((?!api|_next/static|_next/image|.*\\..*).*)'],
};
