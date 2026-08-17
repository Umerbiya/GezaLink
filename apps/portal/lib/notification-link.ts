/**
 * `in_app_notifications` is shared across the portal, partner-app, and the mobile
 * marketplace client, so a notification's `deep_link` may target a portal dashboard
 * route (e.g. `/dashboard/finance/my-ledger`) or a mobile route (`/listing/<id>`,
 * `/(tabs)/profile`) that has no public-web equivalent. Resolve every deep-link to a
 * real public-web path before turning it into a clickable link — returning `null`
 * (no navigation) when there's no sensible destination — so the tenant never lands
 * on a 404. The web mirror of mobile `lib/deep-link.ts`.
 */
const KNOWN_STATIC_ROUTES = new Set([
  '/',
  '/listings',
  '/map',
  '/favorites',
  '/saved-searches',
  '/discounts',
  '/account',
  '/account/leads',
  '/account/profile',
  '/appointments',
  '/offers',
  '/notifications',
  '/owner',
]);

const KNOWN_DYNAMIC_PREFIXES = ['/listings/', '/appointments/', '/offers/', '/owner/'];

/**
 * Map a shared `deep_link` to a public-web href, or `null` when it points somewhere
 * this app can't render. Mobile-only spellings are normalised (`/listing/<id>` →
 * `/listings/<id>`); portal-dashboard links resolve to `null`.
 */
export function resolveNotificationHref(deepLink: string | null): string | null {
  if (!deepLink) return null;
  let clean = deepLink.split('?')[0].replace(/\/+$/, '') || '/';

  // Mobile uses the singular `/listing/<id>`; the public-web detail route is plural.
  if (clean === '/listing') clean = '/listings';
  else if (clean.startsWith('/listing/')) clean = `/listings/${clean.slice('/listing/'.length)}`;

  if (KNOWN_STATIC_ROUTES.has(clean)) return clean;
  if (KNOWN_DYNAMIC_PREFIXES.some((p) => clean.startsWith(p) && clean.length > p.length)) return clean;
  return null;
}
