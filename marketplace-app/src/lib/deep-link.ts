/**
 * `in_app_notifications` is shared across the portal, partner-app, and this mobile
 * client — a notification generated for a broker's web dashboard (e.g.
 * `/dashboard/finance/my-ledger`) can land in the same signed-in user's row here.
 * Guard every deep-link navigation against this app's actual route table instead of
 * blindly pushing, otherwise the user lands on Expo Router's unmatched-route screen.
 *
 * `/requests`, `/appointments` and `/discounts` are deliberately absent (v2 S1.1): their screens are deleted,
 * so a push notification that still points at one is dropped instead of opening a removed surface.
 * `/inbox` is the Inbox tab and `/inbox/<id>` one conversation (S5.6): a message push and the digest link to them.
 * `/viewings` and `/viewings/<id>` are the S5.3 screens that replace the appointments (a viewing reminder opens its own).
 */
const KNOWN_STATIC_ROUTES = new Set([
  '/',
  '/search',
  '/favorites',
  '/account',
  '/map',
  '/notifications',
  '/saved-searches',
  '/legal',
  '/about',
  '/profile',
  '/my-listings',
  '/my-listings/new',
  '/verification',
  '/offers',
  '/viewings',
  '/inbox',
  // Old notifications and shared links; each redirects into the lister area (S3.6).
  '/owner',
  '/owner/new',
]);

// `/orders/<id>` is a posting fee's payment screen (S4.4); every order notice opens it.
const KNOWN_DYNAMIC_PREFIXES = ['/listing/', '/my-listings/', '/verification/', '/owner/', '/offers/', '/viewings/', '/orders/', '/inbox/'];

// Deleted screens that a dynamic prefix would otherwise swallow (`/owner/offers` would open `owner/[id]`).
const REMOVED_ROUTES = new Set(['/owner/offers', '/owner/boost']);

export function isKnownRoute(path: string): boolean {
  const clean = path.split('?')[0];
  if (REMOVED_ROUTES.has(clean)) return false;
  if (KNOWN_STATIC_ROUTES.has(clean)) return true;
  return KNOWN_DYNAMIC_PREFIXES.some((prefix) => clean.startsWith(prefix) && clean.length > prefix.length);
}

/**
 * The route to open for a notification's `deep_link`, or `null` when this build has no such screen. The server writes one
 * vocabulary for both clients, so a few of its spellings are mapped to this app's routes: every verification notice opens
 * `/account/verification` (`VERIFICATION_DEEP_LINK`), which here is the verification screen.
 */
export function resolveDeepLink(path: string): string | null {
  const [clean, query] = path.split('?');
  if (clean === '/account/verification') return query ? `/verification?${query}` : '/verification';
  return isKnownRoute(path) ? path : null;
}
