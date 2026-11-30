/**
 * `in_app_notifications` is shared across the portal, partner-app, and this mobile
 * client — a notification generated for a broker's web dashboard (e.g.
 * `/dashboard/finance/my-ledger`) can land in the same signed-in user's row here.
 * Guard every deep-link navigation against this app's actual route table instead of
 * blindly pushing, otherwise the user lands on Expo Router's unmatched-route screen.
 *
 * `/requests`, `/appointments` and `/discounts` are deliberately absent (v2 S1.1): their screens are hidden,
 * so a push notification that still points at one is dropped instead of opening a removed surface.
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
  '/owner',
  '/owner/new',
  '/owner/boost',
  '/owner/offers',
  '/offers',
]);

const KNOWN_DYNAMIC_PREFIXES = ['/listing/', '/owner/', '/offers/'];

export function isKnownRoute(path: string): boolean {
  const clean = path.split('?')[0];
  if (KNOWN_STATIC_ROUTES.has(clean)) return true;
  return KNOWN_DYNAMIC_PREFIXES.some((prefix) => clean.startsWith(prefix) && clean.length > prefix.length);
}
