import type { NextConfig } from 'next';
// Force Vercel redeployment after lockfile update
import createNextIntlPlugin from 'next-intl/plugin';
import withBundleAnalyzer from '@next/bundle-analyzer';
import { withSentryConfig } from '@sentry/nextjs';
import { loadEnvConfig } from '@next/env';

const projectDir = process.cwd();
loadEnvConfig(projectDir);

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const supabaseRef =
  supabaseUrl.match(/https?:\/\/([^.]+)\.supabase\.co/)?.[1] ??
  process.env.SUPABASE_PROJECT_REF ??
  'axsprpztosatvolqnyvm';

// Optional CDN in front of media storage (Cloudflare R2 custom domain, etc.).
// When set, it's automatically added to next/image remotePatterns + CSP img-src
// so flipping the read host is a one-env-var change.
const mediaCdnHostname = (() => {
  const raw = process.env.NEXT_PUBLIC_MEDIA_CDN_BASE;
  if (!raw) return null;
  try {
    return new URL(raw).hostname;
  } catch {
    return null;
  }
})();

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  // Automatically transpile workspace packages that ship raw TypeScript.
  transpilePackages: [
    '@Gezalink/core-sdk',
    '@Gezalink/database',
    '@Gezalink/ui-web',
    '@Gezalink/api',
  ],
  serverExternalPackages: ['@prisma/client'],
  images: {
    // Lock down to the Supabase CDN only — prevents the Next.js image
    // optimization proxy from being used as an open SSRF relay.
    remotePatterns: [
      {
        protocol: 'https',
        // Set SUPABASE_PROJECT_REF in your environment (e.g. in Vercel).
        // Falls back to a safe placeholder that blocks all external images
        // if the variable is missing — fail-closed, not fail-open.
        hostname: `${supabaseRef}.supabase.co`,
        pathname: '/storage/v1/**',
      },
      {
        // Allow the Next.js image CDN transform path as well
        protocol: 'https',
        hostname: `${supabaseRef}.supabase.co`,
        pathname: '/render/image/**',
      },
      {
        // Demo/seed listing imagery is hosted on Unsplash (see the listings seed).
        // Real uploads land on the Supabase CDN above; this keeps seed photos rendering.
        protocol: 'https',
        hostname: 'images.unsplash.com',
        pathname: '/**',
      },
      ...(mediaCdnHostname
        ? [
            {
              protocol: 'https' as const,
              hostname: mediaCdnHostname,
              pathname: '/**',
            },
          ]
        : []),
    ],
    formats: ['image/webp', 'image/avif'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            // unsafe-eval REMOVED — Next.js does not require it.
            // unsafe-inline is still required for Next.js inline scripts.
            // connect-src includes wss:// for Supabase Realtime.
            value: [
              "default-src 'self'",
              `img-src 'self' data: https://${supabaseRef}.supabase.co https://images.unsplash.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://unpkg.com${mediaCdnHostname ? ` https://${mediaCdnHostname}` : ''}`,
              `script-src 'self' 'unsafe-inline' https://va.vercel-scripts.com https://us-assets.i.posthog.com${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com",
              `connect-src 'self' https://${supabaseRef}.supabase.co wss://${supabaseRef}.supabase.co https://us.i.posthog.com https://us-assets.i.posthog.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org`,
              "frame-ancestors 'none'",
            ].join('; '),
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'geolocation=(self), camera=(), microphone=()',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
        ],
      },
    ];
  },
};

const withAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
});

const configWithAnalyzerAndIntl = withAnalyzer(withNextIntl(nextConfig));

export default withSentryConfig(configWithAnalyzerAndIntl, {
  org: 'Gezalink',
  project: 'Gezalink-web',
  silent: true,
  widenClientFileUpload: true,
  reactComponentAnnotation: {
    enabled: true,
  },
  hideSourceMaps: true,
  disableLogger: true,
});
