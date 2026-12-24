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
  '/account',
  '/account/profile',
  '/account/verification',
  '/viewings',
  '/viewings/received',
  '/offers',
  '/inbox',
  '/notifications',
  '/owner',
  '/dashboard',
]);

// `/inbox/<conversation>` is where a message push and the digest land (S5.6).
const KNOWN_DYNAMIC_PREFIXES = ['/listings/', '/viewings/', '/offers/', '/inbox/', '/dashboard/'];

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

  // The mobile owner screens became the web dashboard (S3.5): `/owner` is the dashboard, `/owner/<id>` that listing.
  if (clean === '/owner') clean = '/dashboard';
  else if (clean.startsWith('/owner/')) clean = `/dashboard/listings/${clean.slice('/owner/'.length)}/edit`;

  // The v1 appointments became the viewings (S5.3): an old notification still opens the list.
  if (clean === '/appointments' || clean.startsWith('/appointments/')) clean = '/viewings';

  if (KNOWN_STATIC_ROUTES.has(clean)) return clean;
  if (KNOWN_DYNAMIC_PREFIXES.some((p) => clean.startsWith(p) && clean.length > p.length)) return clean;
  return null;
}

// ---------------------------------------------------------------------------
// Staff (admin portal) notification links
// ---------------------------------------------------------------------------

/**
 * `resolveNotificationHref` above serves the public marketplace. Staff read the same
 * `in_app_notifications` table in the admin shell, and the rows they receive can carry
 * routes of the v1 workflow (`/admin/requirements/<id>`, `/offers/<id>`, `/admin/leads/...`,
 * `/dashboard/...`) that v2 S1.3 deleted. This keeps only a link into a route the admin
 * console still has, and otherwise returns `null` so the row renders without a link
 * instead of leading to a 404.
 */
const KEPT_ADMIN_PREFIXES = [
  '/admin/listings',
  '/admin/listing-reports',
  '/admin/moderation',
  '/admin/users',
  '/admin/geography',
  '/admin/settings',
  '/admin/system-config',
  '/admin/audit',
  '/admin/notifications',
];

const isKeptAdminRoute = (path: string) =>
  path === '/admin' || KEPT_ADMIN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));

export function resolveStaffNotificationHref(deepLink: string | null): string | null {
  if (!deepLink) return null;

  const [pathAndQuery, hash = ''] = deepLink.split('#');
  const [rawPath, query = ''] = pathAndQuery.split('?');
  const path = rawPath.replace(/\/+$/, '') || '/';
  const suffix = `${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`;

  // Portal links from before the /admin prefix. Nothing writes these any more (P1.5,
  // 2026-10-19); this only keeps notifications already stored in the table working.
  const target = path.startsWith('/dashboard/') ? `/admin/${path.slice('/dashboard/'.length)}` : path;

  return isKeptAdminRoute(target) ? `${target}${suffix}` : null;
}
