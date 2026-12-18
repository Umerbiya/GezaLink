import { NextRequest, NextResponse } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { hasSessionCookie, readPortalSession } from '@Gezalink/auth/session-cookie';
import { checkRevoked, isRevocationListConfigured } from '@Gezalink/auth/revocation';
import { routing } from '@/i18n/routing';
import { isPortalRole, isRemovedAdminRoute, isRouteAllowed } from '@/lib/route-rules';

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
 *      free of a network round-trip. The one exception is a listing's own
 *      address, which asks (and remembers for seconds) whether the listing is
 *      gone, hidden or unknown, because only the proxy can set a 410 or a real
 *      404 for it (S6.6, dec-13 F4).
 *   3. Admin paths (`/{locale}/admin/*`) additionally enforce RBAC.
 *
 * Route → Allowed roles (locale-stripped), the full table is `ROUTE_RULES`:
 *   /admin/geography      → admin           (v2 roles, read as stamped on the session: a v1 value reaches nothing)
 *   /admin/system-config  → admin
 *   /admin/users          → admin, moderator; finance read-only
 *   /admin/*              → any staff role (admin, moderator, finance)
 *   removed v1 surfaces   → 404 for everyone (`REMOVED_ADMIN_PREFIXES`)
 *   /auth/*               → public (authed staff bounce to /{locale}/admin)
 *
 * ---------------------------------------------------------------------------
 * How identity is read
 * ---------------------------------------------------------------------------
 * One **verified** read of Better Auth's signed cookie cache (HMAC-SHA256 over
 * `{ session, user }`), which also carries `portalRole` and `portalStatus`
 * (`profiles.role` / `profiles.status`), stamped onto the session at creation by
 * `databaseHooks.session.create.before`. A tampered cookie fails the signature
 * and there is no network round trip. See `packages/auth/src/session-cookie.ts`.
 *
 * The cost of caching the role in a cookie is staleness, bounded by the cache's
 * 5-minute max age:
 *
 *   - a **demotion** may take up to 5 minutes to bite; `syncSessionClaims()` is
 *     called by the role-changing actions so the window starts immediately
 *     rather than at the next sign-in.
 *   - a **revocation** may not wait at all, because it is a security block. It is
 *     checked against a Redis deny-list on every `/admin/*` request
 *     (`packages/auth/src/revocation.ts`), which is one ~0.2ms GET.
 *   - `assertActiveAssignment()` at the action layer still re-reads Postgres on
 *     every write. Defence in depth.
 *
 * Two fail-closed paths worth finding here rather than in an incident:
 *
 *   - **cookie present but cache absent or expired** → we know the visitor is
 *     signed in but not who they are. That is NOT treated as "signed out" (which
 *     would bounce a legitimate admin to the login page every 5 minutes) and NOT
 *     treated as allowed. It falls through to `fetchAccessFromApi()`, an
 *     authoritative lookup against our own Node runtime.
 *   - **Redis unreachable or unconfigured** → `checkRevoked()` returns
 *     `'unknown'`, never `'allowed'`, and we fall back to the same authoritative
 *     lookup, which reads `profiles.status` from Postgres. A Redis outage
 *     degrades to the slower authoritative path instead of becoming a
 *     revocation bypass.
 */

const handleI18n = createMiddleware(routing);

/**
 * Pages under `/account` that a guest may open. The store listings need a public address that explains account deletion (Google Play asks
 * for a web path, dec-13 R3.2); it only explains and links to sign-in, so it has nothing to protect. Every other `/account/*` path stays
 * behind the cookie check below.
 */
const PUBLIC_ACCOUNT_PAGES: ReadonlySet<string> = new Set(['/account/delete']);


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
// Identity — verified, and zero-network on the happy path
// ---------------------------------------------------------------------------

interface PortalAccess {
  role: string;
  /** `profiles.status`: active | suspended | deleted (§0.1). Only `active` reaches the console. */
  status: string;
  userId: string;
}

/**
 * The authoritative fallback, used only when the signed cookie cache is missing
 * or has aged out.
 *
 * One hop to the portal's own `/api/auth/session-context` route, which runs in
 * the Node runtime, validates the session through Better Auth and reads
 * `profiles` through Prisma. It lives in the portal, not in `apps/api`, so the
 * middleware does not route through a second container for something it can
 * answer itself.
 *
 * It forwards the incoming cookies: the route authenticates the *visitor*, not
 * the middleware, so there is no service key to leak.
 */
async function fetchAccessFromApi(request: NextRequest): Promise<PortalAccess | null> {
  try {
    // Loopback in production, never `request.nextUrl.origin` (unreachable behind the edge proxy: see `lookupOrigin`). With the
    // origin, every session check after the 5-minute cookie cache expired failed and sent staff to the login page (dec-13 R5.6).
    const url = new URL('/api/auth/session-context', lookupOrigin(request));
    const res = await fetch(url, {
      headers: { cookie: request.headers.get('cookie') ?? '', Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { userId?: string; role?: string | null; status?: string | null };
    if (!body?.userId || !body.role) return null;
    // A role with no status cannot happen (both are NOT NULL), and if it ever did, the safe answer is no access.
    return { userId: body.userId, role: body.role, status: body.status ?? 'deleted' };
  } catch {
    return null;
  }
}

/**
 * Resolve the caller's portal access, preferring the verified cookie cache and
 * falling back to the authoritative lookup.
 *
 * Returns `null` for "not signed in, or not staff" — every caller treats that as
 * a redirect to login, so every uncertain case ends up at the login page rather
 * than inside the admin surface.
 */
async function resolveAccess(request: NextRequest): Promise<PortalAccess | null> {
  if (!hasSessionCookie(request)) return null;

  const cached = await readPortalSession(request);
  if (cached?.role && cached.status) {
    return { userId: cached.userId, role: cached.role, status: cached.status };
  }
  // Signed in, but the cache is absent, expired, or the session predates the
  // role and status being stamped on it in v2 terms (a session minted before the S2.3 migration carries v1 values,
  // which the cookie reader refuses to parse). Ask authoritatively rather than guess either way: the answer
  // is the profile as it is now, so such a session heals itself instead of locking staff out.
  return fetchAccessFromApi(request);
}

/**
 * Immediate revocation. Three-valued on purpose — see
 * `packages/auth/src/revocation.ts`. `'unknown'` must never be read as
 * `'allowed'`, so it escalates to the authoritative lookup instead.
 */
async function isRevoked(request: NextRequest, access: PortalAccess): Promise<boolean> {
  // Suspended and deleted both lose the console: the deny-list is keyed on both (roles-and-permissions §1).
  if (access.status !== 'active') return true;

  const verdict = await checkRevoked(access.userId);
  if (verdict === 'revoked') return true;
  if (verdict === 'allowed') return false;

  // 'unknown': Redis is absent (dev) or unreachable. If it is not configured at
  // all there is nothing to escalate to beyond the database, so re-read status
  // authoritatively. `profiles.status` there is the source of truth.
  const fresh = await fetchAccessFromApi(request);
  if (!fresh) {
    // Cannot establish status either way. Fail closed for a security block, and
    // only when the deny-list was supposed to be there — in dev, with no Redis
    // and no reachable route, this would otherwise lock the portal.
    return isRevocationListConfigured();
  }
  return fresh.status !== 'active';
}

// ---------------------------------------------------------------------------
// Gone listings (S6.6)
// ---------------------------------------------------------------------------

const LISTING_PAGE = /^\/listings\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * What the proxy does with a listing address: `ok` (let the page render: live, closed inside its 30 days, or the lookup failed),
 * `gone` (410), or `not_found` (404: hidden or unknown).
 */
type ListingGate = 'ok' | 'gone' | 'not_found';

/**
 * How long a lookup is remembered, per process. `gone` is terminal (a removed, archived or deleted listing never returns, and a closed
 * one past its 30 days stays past them), so it is kept for minutes. Every other answer can change at any moment (a lister resumes a
 * paused listing, a moderator takes one down), and the cost of asking again is one primary-key read, so it is kept for seconds: a
 * crawler walking thousands of ids costs one lookup each either way, and a take-down shows up as 410 within this window (dec-13 R5.3, F4a;
 * it used to be a minute for everything).
 */
const GATE_TTL_MS: Record<ListingGate, number> = { gone: 5 * 60_000, ok: 10_000, not_found: 10_000 };
const GATE_CACHE_MAX = 5000;
const goneCache = new Map<string, { gate: ListingGate; at: number }>();

/**
 * Where the lookup goes. In production it is this process itself, on loopback: `request.nextUrl.origin` is built from the forwarded
 * headers, so behind the edge proxy it is `https://<host>` plus the container's own port, which nothing answers. Every lookup then
 * failed, the failure meant "let the page decide", and the gate never ran (dec-13 R5.3, found on staging: it is why a removed listing
 * answered 200 for minutes and a hidden one was a soft 404). Outside production (`next dev`, tests) the request's own origin is right.
 */
function lookupOrigin(request: NextRequest): string {
  if (process.env.NODE_ENV !== 'production') return request.nextUrl.origin;
  return process.env.PORTAL_INTERNAL_ORIGIN || `http://127.0.0.1:${process.env.PORT || '3000'}`;
}

/**
 * What this listing's address should answer. A page cannot choose its status (`notFound()` is a 200 once the route's `loading.tsx` has
 * streamed its shell, F4b; and a 410 is not something a page can say at all), so the proxy asks `/api/listing-availability/<id>` and
 * rewrites: a gone listing to the marketplace's "gone" page with 410, a hidden or unknown one to its "unavailable" page with 404. Any
 * failure is `ok`: the page then decides for itself (a 404 body at worst), never a 410 or a 404 from a guess.
 */
async function listingGate(request: NextRequest, id: string): Promise<ListingGate> {
  const hit = goneCache.get(id);
  if (hit && Date.now() - hit.at < GATE_TTL_MS[hit.gate]) return hit.gate;
  try {
    const res = await fetch(new URL(`/api/listing-availability/${id}`, lookupOrigin(request)), {
      signal: AbortSignal.timeout(2000),
      cache: 'no-store',
    });
    if (!res.ok) return 'ok';
    const { kind } = (await res.json()) as { kind?: string };
    const gate: ListingGate = kind === 'gone' ? 'gone' : kind === 'hidden' || kind === 'missing' ? 'not_found' : 'ok';
    if (goneCache.size >= GATE_CACHE_MAX) goneCache.clear();
    goneCache.set(id, { gate, at: Date.now() });
    return gate;
  } catch {
    return 'ok';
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
    const access = await resolveAccess(request);
    if (!access || !isPortalRole(access.role)) {
      return NextResponse.redirect(loginUrl());
    }

    // Suspended or deleted → no portal access at all (§0.1, §1.5). Checked against
    // the Redis deny-list as well as the (up to 5-minute stale) cached status, so
    // revocation takes effect immediately rather than at the next cache refresh.
    if (await isRevoked(request, access)) {
      return NextResponse.redirect(loginUrl('revoked'));
    }

    // Surfaces v2 removed (S1.1): a 404 for every role. Rewritten to the marketplace catch-all, which calls
    // `notFound()`, so the status is a real 404 and the chrome is the same as for any unknown URL. Checked
    // after the session so a guest still goes to login rather than learning which routes used to exist.
    if (isRemovedAdminRoute(rest)) {
      return NextResponse.rewrite(new URL(`/${locale}/not-found`, request.url), { status: 404 });
    }

    // Fine-grained route enforcement on the locale-stripped path. The table and
    // the first-match-wins logic live in @/lib/route-rules so they can be tested
    // directly (plan §2.8); this is the only caller.
    if (!isRouteAllowed(rest, access.role)) {
      return NextResponse.redirect(new URL(`/${locale}/admin`, request.url));
    }

    // Only an `active` account reaches this point (isRevoked above). Let i18n produce the
    // response (locale cookie/prefix) and attach the access headers.
    const response = handleI18n(request);
    response.headers.set('x-portal-role', access.role);
    response.headers.set('x-portal-uid', access.userId);
    response.headers.set('x-portal-status', access.status);
    return response;
  }

  // ── Auth pages: bounce already-authed staff into the admin home ───────────
  if (rest === '/auth' || rest.startsWith('/auth/')) {
    const hasError = request.nextUrl.searchParams.has('error');
    if (!hasError && hasSessionCookie(request)) {
      const access = await resolveAccess(request);
      // Deliberately the cheap status check, not isRevoked(): this only decides
      // whether to *skip* the login page, and the hard block is enforced on
      // /admin/* itself. Spending a Redis GET to decide whether to show a login
      // form would be paying for the same answer twice.
      if (access && isPortalRole(access.role) && access.status === 'active') {
        return NextResponse.redirect(new URL(`/${locale}/admin`, request.url));
      }
    }
    return handleI18n(request);
  }

  // ── Authenticated tenant surfaces (/account, /dashboard, /become-agency, /offers, /viewings, /notifications) ─
  // Cheap cookie presence check only — role / is_owner is enforced at the page
  // level. No service-role lookup here so guest marketplace stays lookup-free.
  if (
    !PUBLIC_ACCOUNT_PAGES.has(rest) &&
    (rest === '/account' ||
    rest.startsWith('/account/') ||
    rest === '/dashboard' ||
    rest.startsWith('/dashboard/') ||
    rest === '/become-agency' ||
    rest === '/offers' ||
    rest.startsWith('/offers/') ||
    rest === '/appointments' ||
    rest.startsWith('/appointments/') ||
    rest === '/viewings' ||
    rest.startsWith('/viewings/') ||
    rest === '/notifications')
  ) {
    // Cookie presence only — deliberately NOT a verified read. These routes
    // re-check identity at the page/action layer (role and `is_owner` gating
    // happens there), so the middleware's only job is to route a guest to the
    // sign-in modal instead of rendering an empty account page. Verifying here
    // would add work without adding a guarantee.
    if (!hasSessionCookie(request)) {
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

  // ── A listing that is gone answers 410, a hidden or unknown one 404 (S6.6, F4) ──
  // Only a locale-prefixed GET or HEAD of a listing address. Everything else on the public site stays lookup-free.
  const listingMatch = LISTING_PAGE.exec(rest);
  if (listingMatch && pathname !== rest && (request.method === 'GET' || request.method === 'HEAD')) {
    const gate = await listingGate(request, listingMatch[1].toLowerCase());
    if (gate !== 'ok') {
      const gone = gate === 'gone';
      const response = NextResponse.rewrite(new URL(`/${locale}/${gone ? 'gone' : 'listing-unavailable'}`, request.url), {
        status: gone ? 410 : 404,
      });
      response.headers.set('X-Robots-Tag', 'noindex');
      return response;
    }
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
