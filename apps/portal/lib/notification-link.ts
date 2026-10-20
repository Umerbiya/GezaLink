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
  '/account/requests',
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

  // "My enquiries" (leads) became "My property requests" in Phase 3.7; notifications
  // written before the rename still carry the old path.
  if (clean === '/account/leads') clean = '/account/requests';

  if (KNOWN_STATIC_ROUTES.has(clean)) return clean;
  if (KNOWN_DYNAMIC_PREFIXES.some((p) => clean.startsWith(p) && clean.length > p.length)) return clean;
  return null;
}

// ---------------------------------------------------------------------------
// Staff (admin portal) notification links
// ---------------------------------------------------------------------------

/**
 * `resolveNotificationHref` above serves the public marketplace. Staff read the same
 * `in_app_notifications` table in the admin shell, and the rows they receive carry
 * three kinds of link: admin routes written by the new workflow functions
 * (`/admin/requirements/<id>`), customer-style routes written for both audiences by
 * the SQL core (`/offers/<id>` goes to a responder who is staff), and links that
 * pre-date the rewrite (`/admin/leads/<id>`, `/admin/call-center/...`,
 * `/dashboard/...`). This maps all of them to a route that exists, or `null`.
 *
 * Retired `/admin/leads/:id`, `/admin/call-center/lead/:id`, `/admin/call-center/requests/:id`
 * and `/admin/call-center/:attemptId` are redirected by next.config.ts to
 * `/admin/legacy/...`, so they pass through here untouched. Legacy templates
 * (`lead_*`, `sla_breach_alert`) whose link cannot be resolved land on
 * `/admin/requirements`, the nearest surface for what a lead became.
 */
const RETIRED_ADMIN_PREFIXES = [
  '/admin/leads',
  '/admin/call-center',
  '/admin/advisor/cases',
  '/admin/advisor/availability',
  '/admin/advisor/follow-ups',
  '/admin/advisor/offers',
  '/admin/reports/leads-funnel',
  '/admin/reports/call-center',
];

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const REDIRECTED_LEGACY = [
  new RegExp(`^/admin/leads/${UUID}$`),
  new RegExp(`^/admin/call-center/lead/${UUID}$`),
  new RegExp(`^/admin/call-center/requests/${UUID}$`),
  new RegExp(`^/admin/call-center/${UUID}$`),
];

const isLegacyTemplate = (templateId?: string | null) =>
  !!templateId && (templateId.startsWith('lead_') || templateId === 'sla_breach_alert');

export function resolveStaffNotificationHref(
  deepLink: string | null,
  templateId?: string | null,
): string | null {
  const fallback = isLegacyTemplate(templateId) ? '/admin/requirements' : null;
  if (!deepLink) return fallback;

  const [pathAndQuery, hash = ''] = deepLink.split('#');
  const [rawPath, query = ''] = pathAndQuery.split('?');
  const path = rawPath.replace(/\/+$/, '') || '/';
  const suffix = `${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`;

  if (path.startsWith('/admin')) {
    const retired = RETIRED_ADMIN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
    if (!retired) return `${path}${suffix}`;
    // These four shapes are redirected to /admin/legacy/... by next.config.ts.
    if (REDIRECTED_LEGACY.some((re) => re.test(path))) return `${path}${suffix}`;
    return '/admin/requirements';
  }

  // Customer-style links written by the SQL core for staff recipients.
  if (path === '/offers') return '/admin/offers';
  if (path.startsWith('/offers/') && path.length > '/offers/'.length) return `/admin${path}`;
  if (path === '/appointments' || path.startsWith('/appointments/')) return '/admin/showings';

  // Portal links from before the /admin prefix. Nothing writes these any more (P1.5,
  // 2026-10-19); this only keeps notifications already stored in the table working.
  if (path === '/dashboard/schedule/showings') return '/admin/schedule';
  if (path === '/dashboard/leases') return '/admin/lease-contracts';
  if (path.startsWith('/dashboard/')) return `/admin/${path.slice('/dashboard/'.length)}${suffix}`;

  return fallback;
}
