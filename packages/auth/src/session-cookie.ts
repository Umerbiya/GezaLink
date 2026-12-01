/**
 * Reading identity inside Next middleware, with no database and no network.
 *
 * Migration plan §2.6. The Supabase code this replaces did two things per
 * `/admin/*` request: base64-decode a chunked `sb-<ref>-auth-token` cookie
 * **without verifying its signature**, then `fetch` the Supabase REST API with
 * the service-role key to read `profiles.role`. The plan calls the unverified
 * decode out explicitly, and it is right to: the decode alone told you nothing,
 * and the REST lookup was what made the result trustworthy.
 *
 * Both halves collapse into one verified read here:
 *
 *   - `readPortalSession()` verifies Better Auth's **cookie cache** — a signed
 *     (HMAC-SHA256, `strategy: 'compact'`) copy of `{ session, user }` — using
 *     the shared secret. A forged or tampered cookie fails the signature; there
 *     is no "decode and hope".
 *   - `portalRole` / `portalStatus` ride inside that verified payload
 *     (stamped once per session by `databaseHooks.session.create.before`), so
 *     the REST round trip is gone rather than replaced.
 *
 * The cost of putting role in the cookie is staleness, bounded by the cache's
 * 5-minute `maxAge`. That is fine for a *demotion* and not fine for a
 * *revocation*, which is a security block — so revocation does not rely on this
 * at all. See `./revocation.ts`.
 *
 * This module must stay importable from the Edge runtime: no Prisma, no
 * `@Gezalink/api`, no Node built-ins. `better-auth/cookies` is Web-Crypto only.
 */

import { getCookieCache, getSessionCookie } from 'better-auth/cookies';

import { parseRole, parseStatus, type V2Role, type V2Status } from '@Gezalink/core-sdk/roles';

import { COOKIE_PREFIX, SESSION_CACHE_MAX_AGE_SECONDS } from './constants';

export type PortalSession = {
  userId: string;
  /**
   * `profiles.role` as of session creation (or last cache refresh); `null` when the stamp is missing or is not a v2 role
   * (a session minted before the S2.3 migration carries a v1 value, which is deliberately not understood).
   */
  role: V2Role | null;
  /** `profiles.status`: active | suspended | deleted; `null` when missing or not a v2 status. */
  status: V2Status | null;
  email: string | null;
};

function secret(): string {
  return (
    process.env.BETTER_AUTH_SECRET ||
    // Mirrors the dev fallback in ./index.ts. In production the auth instance
    // throws before a cookie is ever signed, so this branch cannot be reached
    // with a real session.
    'gezalink-development-secret-do-not-use-in-production'
  );
}

/**
 * Is there a session cookie at all? Cheap, unverified, and used only to decide
 * "definitely a guest" vs "worth verifying" — never to authorize anything.
 */
export function hasSessionCookie(request: Request): boolean {
  return getSessionCookie(request, { cookiePrefix: COOKIE_PREFIX }) !== null;
}

/**
 * The verified, zero-network read. Returns `null` when there is no session, when
 * the signature does not verify, or when the cache has aged out past
 * `maxAge` — the caller must then fall back to an authoritative lookup rather
 * than treat the absence as "signed out".
 *
 * Distinguishing those two cases is what `hasSessionCookie()` is for:
 *   no cookie          → guest, redirect to login
 *   cookie, no cache   → signed in but role unknown, go ask
 */
export async function readPortalSession(request: Request): Promise<PortalSession | null> {
  // Not parameterised with a custom payload type: `getCookieCache`'s generic is
  // constrained to Better Auth's own `CookieCachePayload`, which lives in
  // `@better-auth/core` — a transitive package this one does not depend on
  // directly, and should not start depending on to name one type. The two extra
  // fields are read off the result instead, which is where they actually come
  // from: `session.additionalFields` in ./index.ts puts them on the session row,
  // and the cache serialises that row as-is.
  const cached = await getCookieCache(request, {
    cookiePrefix: COOKIE_PREFIX,
    secret: secret(),
    isSecure: process.env.NODE_ENV === 'production',
    strategy: 'compact',
  }).catch(() => null);

  if (!cached?.session?.userId) return null;

  const stamped = cached.session as { portalRole?: string | null; portalStatus?: string | null };
  return {
    userId: cached.session.userId,
    role: parseRole(stamped.portalRole),
    status: parseStatus(stamped.portalStatus),
    email: cached.user?.email ?? null,
  };
}

export { SESSION_CACHE_MAX_AGE_SECONDS };
