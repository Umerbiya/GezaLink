/**
 * Notification and shared-link routing (S6.4).
 *
 * `in_app_notifications.deep_link` and a push's `data.deep_link` are written by the server, from one vocabulary shared with the web
 * (`notifications.templates`, held here by `core-sdk/src/__fixtures__/notification-links.json`, which `deep-link.test.ts` resolves row by
 * row). Two things can go wrong with a link, and both land the person on Expo Router's unmatched-route screen: the server names a screen
 * this build has not got (an old build, a web-only path), or it spells a screen differently from the app. So every navigation goes
 * through {@link resolveDeepLink}: it maps the server's spellings to this app's routes and returns `null` for anything else, and the
 * caller then opens the notification list instead of pushing a dead route.
 *
 * What is NOT here on purpose: `/requests`, `/appointments` and `/discounts` (their screens are deleted, v2 S1.1), a staff console path
 * (`/admin/...`, the table is shared with the portal), and anything that is not a path on this app (`//host`, `https://...`, `..`).
 */

/** Screens with no parameter. */
const STATIC_ROUTES = new Set([
  '/',
  '/search',
  '/favorites',
  '/account',
  '/inbox',
  '/map',
  '/notifications',
  '/notification-settings',
  '/saved-searches',
  '/legal',
  '/about',
  '/profile',
  '/my-listings',
  '/my-listings/new',
  '/verification',
  '/offers',
  '/viewings',
  '/plan',
  '/invoices',
  '/orders',
  '/become-agency',
  '/account-delete',
]);

/**
 * Screens with parameters, as the segments after the first one. A `*` is one id; a path has exactly the listed depth, so
 * `/listing/<id>/anything` is not a route.
 */
const PARAM_ROUTES: readonly (readonly string[])[] = [
  ['listing', '*'],
  ['my-listings', '*'],
  ['my-listings', '*', 'edit'],
  ['my-listings', '*', 'boost'],
  ['my-listings', '*', 'renew'],
  ['verification', '*'],
  ['offers', '*'],
  ['viewings', '*'],
  ['orders', '*'],
  ['inbox', '*'],
];

/** Deleted screens that a parameter route would otherwise swallow (`/owner/offers` would be `owner/[id]`). */
const REMOVED_OWNER_SEGMENTS = new Set(['offers', 'boost']);

function splitPath(path: string): { clean: string; query: string } {
  const at = path.search(/[?#]/);
  if (at === -1) return { clean: path, query: '' };
  return { clean: path.slice(0, at), query: path[at] === '?' ? path.slice(at).split('#')[0] : '' };
}

/** A path this app could navigate to at all: absolute, one slash at the start, no empty or dot segment, no scheme. */
function isPlainPath(clean: string): boolean {
  if (!clean.startsWith('/') || clean.startsWith('//') || clean.includes('\\')) return false;
  const segments = clean.split('/').slice(1);
  if (clean !== '/' && segments.some((s, i) => (s === '' && i < segments.length - 1) || s === '.' || s === '..')) return false;
  return !/[\s\u0000-\u001f]/.test(clean);
}

function matchesParamRoute(segments: string[]): boolean {
  return PARAM_ROUTES.some(
    (route) => route.length === segments.length && route.every((part, i) => (part === '*' ? segments[i] !== '' : part === segments[i])),
  );
}

/** Is `path` a screen of this build, spelled the way this app spells it? (The query string is ignored.) */
export function isKnownRoute(path: string): boolean {
  const { clean } = splitPath(path);
  if (!isPlainPath(clean)) return false;
  if (STATIC_ROUTES.has(clean)) return true;
  return matchesParamRoute(clean.split('/').slice(1));
}

/**
 * The server's spellings that are not the app's. Each returns the app route, or `undefined` when the path is not one of them.
 *
 *  - `/account/verification`: every verification notice (`VERIFICATION_DEEP_LINK`); the app's screen is `/verification`.
 *  - `/account/delete`: the address the portal's public deletion page and the store listings give (R3.2); the app's screen is `/account-delete`.
 *  - `/owner`, `/owner/new`, `/owner/<id>`: the v1 spelling of My listings, still written by the boost notices and by old rows.
 *  - `/account/notifications`, `/dashboard/*`, `/listings/<id>`: the portal's spellings, which a link copied from the web can carry.
 */
function translate(segments: string[]): string | undefined {
  const [head, second, third] = segments;
  if (head === 'account' && second === 'verification' && segments.length === 2) return '/verification';
  if (head === 'account' && second === 'notifications' && segments.length === 2) return '/notification-settings';
  if (head === 'account' && second === 'delete' && segments.length === 2) return '/account-delete';
  if (head === 'owner') {
    if (segments.length === 1) return '/my-listings';
    if (segments.length === 2 && !REMOVED_OWNER_SEGMENTS.has(second)) return second === 'new' ? '/my-listings/new' : `/my-listings/${second}`;
    return undefined;
  }
  if (head === 'listings' && segments.length === 2) return `/listing/${second}`;
  if (head === 'dashboard') {
    if (second === 'plan' && segments.length === 2) return '/plan';
    if (second === 'invoices' && segments.length === 2) return '/invoices';
    if (second === 'listings' && segments.length === 2) return '/my-listings';
    if (second === 'listings' && third === 'new' && segments.length === 3) return '/my-listings/new';
    if (second === 'orders' && segments.length === 2) return '/orders';
    if (second === 'orders' && third && segments.length === 3) return `/orders/${third}`;
  }
  if (head === 'offers' && second === 'received' && segments.length === 2) return '/offers';
  if (head === 'viewings' && second === 'received' && segments.length === 2) return '/viewings';
  return undefined;
}

/**
 * The route to open for a notification's `deep_link`, or `null` when this build has no such screen. The query string is kept
 * (`/verification?from=push`). A link the server wrote for the web only (a staff console path, a removed v1 screen) is `null`.
 */
export function resolveDeepLink(path: string): string | null {
  const { clean, query } = splitPath(path.trim());
  if (!isPlainPath(clean)) return null;
  const segments = clean.split('/').slice(1);
  // A spelling is mapped before the table is asked: `/offers/received` is the web's list, and would otherwise read as offer "received".
  const mapped = translate(segments);
  if (mapped) return isKnownRoute(mapped) ? `${mapped}${query}` : null;
  return isKnownRoute(clean) ? `${clean}${query}` : null;
}
