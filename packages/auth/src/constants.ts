/**
 * Values shared between the auth instance and the Edge-runtime helpers.
 *
 * Split out of `./index.ts` on purpose: that module imports Prisma and the whole
 * Better Auth server, which the portal middleware must not pull into an Edge
 * bundle. Anything the middleware needs to *know* (as opposed to *do*) belongs
 * here.
 */

/** The cookie-cache window — and therefore the bound on role staleness (plan §2.6). */
export const SESSION_CACHE_MAX_AGE_SECONDS = 5 * 60;

/** Cookie name prefix; must match `advanced.cookiePrefix` in `./index.ts`. */
export const COOKIE_PREFIX = 'gezalink';
