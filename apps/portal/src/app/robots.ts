import type { MetadataRoute } from 'next';

const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://gezalink.et';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // Private surfaces (locale-prefixed) + API. The marketplace + company
        // pages stay crawlable.
        disallow: [
          '/api/',
          '/*/admin',
          '/*/account',
          '/*/dashboard',
          '/*/become-agency',
          '/*/auth',
          // The body of a 410 (S6.6): not a page to index.
          '/*/gone',
          // The body of a 404 for a hidden or unknown listing (dec-13 F4b).
          '/*/listing-unavailable',
        ],
      },
    ],
    sitemap: `${BASE}/sitemap.xml`,
    host: BASE,
  };
}
