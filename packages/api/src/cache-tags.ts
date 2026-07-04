// Shared public-web cache tags (§5.7). Plain constants — no 'use server' /
// 'server-only' — so both the public-web cache fetchers + revalidate endpoint
// and the portal-side revalidation trigger can import the exact same strings.
//
// The cached public surfaces are the homepage ISR aggregates
// (apps/public-web/src/lib/public-listings.ts). Browse/detail pages are
// force-dynamic and need no invalidation.
export const PUBLIC_CACHE_TAGS = {
  // Any change to the set/order/visibility of active public listings.
  listings: 'public-listings',
  // Boost activation/deactivation affecting the "Featured Listings" section.
  featured: 'public-featured',
  // SystemConfiguration changes surfaced publicly (e.g. anti-leakage threshold).
  config: 'public-system-config',
} as const;

export type PublicCacheTag = (typeof PUBLIC_CACHE_TAGS)[keyof typeof PUBLIC_CACHE_TAGS];
