import { MetadataRoute } from 'next';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://kiraylink.com';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        // Block known scrapers and AI crawlers from portal pages
        userAgent: [
          'AhrefsBot',
          'SemrushBot',
          'DotBot',
          'MJ12bot',
          'BLEXBot',
          'DataForSeoBot',
          'GPTBot',
          'Claude-Web',
          'CCBot',
          'anthropic-ai',
        ],
        disallow: '/',
      },
      {
        userAgent: '*',
        allow: '/',
        // Disallow all authenticated / portal routes
        disallow: [
          '/account/',
          '/account/**',
          '/owner/',
          '/owner/**',
          '/broker/',
          '/broker/**',
          '/auth/',
          '/auth/**',
          '/showings/',
          '/showings/**',
          '/api/',
        ],
      },
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
  };
}

