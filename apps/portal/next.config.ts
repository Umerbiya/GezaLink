import type { NextConfig } from "next";
// Force Vercel redeployment after lockfile update
import { loadEnvConfig } from '@next/env';
import createNextIntlPlugin from 'next-intl/plugin';

// next-intl: point the plugin at the per-request config (locale + messages).
const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

const projectDir = process.cwd();
loadEnvConfig(projectDir);

// Derive the project ref from the URL that IS always set in .env.
// NEXT_PUBLIC_SUPABASE_URL is e.g. "https://axsprpztosatvolqnyvm.supabase.co"
// We just need the subdomain portion before ".supabase.co".
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const supabaseRef =
  supabaseUrl.match(/https?:\/\/([^.]+)\.supabase\.co/)?.[1] ??
  process.env.SUPABASE_PROJECT_REF ??
  'axsprpztosatvolqnyvm';

// Optional CDN in front of media storage (Cloudflare R2 custom domain, etc.).
// When set, it's automatically added to next/image remotePatterns + CSP img-src
// so flipping the read host is a one-env-var change. Mirrors apps/public-web.
const mediaCdnHostname = (() => {
  const raw = process.env.NEXT_PUBLIC_MEDIA_CDN_BASE;
  if (!raw) return null;
  try {
    return new URL(raw).hostname;
  } catch {
    return null;
  }
})();

const nextConfig: NextConfig = {
  transpilePackages: ['@Gezalink/api', '@Gezalink/core-sdk'],
  serverExternalPackages: [
    'pg',
    'pg-native',
    '@prisma/client',
    'prisma',
    '@Gezalink/database',
  ],
  // pg's optional `pg-cloudflare` socket implementation (used under the
  // "workerd" export condition) is invisible to Next's file tracer, which
  // resolves the Node "default" condition at build time and only copies
  // dist/empty.js. Force-include the workerd build so the OpenNext Cloudflare
  // Worker bundle can actually require() it.
  outputFileTracingIncludes: {
    '/*': ['../../node_modules/.pnpm/pg-cloudflare@*/node_modules/pg-cloudflare/dist/**/*'],
  },
  // Turbopack (Next.js 16.x default bundler) resolveAlias with a `browser`
  // conditional: when targeting the browser environment, redirect Node-only
  // packages to an empty stub so they are never bundled into client chunks.
  turbopack: {
    resolveAlias: {
      'pg':               { browser: './src/lib/empty-module.ts' },
      'pg-native':        { browser: './src/lib/empty-module.ts' },
      '@prisma/client':   { browser: './src/lib/empty-module.ts' },
      '.prisma/client':   { browser: './src/lib/empty-module.ts' },
      '@Gezalink/database': { browser: './src/lib/empty-module.ts' },
    },
  },
  // Webpack fallback (for non-Turbopack builds / Vercel CI if turbopack is not used)
  webpack(config, { isServer }) {
    if (!isServer) {
      config.resolve.alias = {
        ...config.resolve.alias,
        pg: false,
        'pg-native': false,
        net: false,
        tls: false,
        'util/types': false,
        '@prisma/client': false,
        '.prisma/client': false,
        '@Gezalink/database': false,
      };
    }
    return config;
  },
  images: {
    // Lock down to the Supabase CDN — prevent open-proxy SSRF via /_next/image
    remotePatterns: [
      {
        protocol: 'https',
        hostname: `${supabaseRef}.supabase.co`,
        pathname: '/storage/v1/**',
      },
      {
        protocol: 'https',
        hostname: `${supabaseRef}.supabase.co`,
        pathname: '/render/image/**',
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
            // unsafe-eval REMOVED — not required by Next.js or any portal dependency.
            // blob: retained for react-dropzone object URLs (file previews).
            value: [
              "default-src 'self'",
              // Dev only: allow Unsplash so seed/sample listing imagery renders.
              // Production stays locked to the Supabase CDN (+ optional media CDN).
              `img-src 'self' blob: data: https://${supabaseRef}.supabase.co https://tiles.openfreemap.org${mediaCdnHostname ? ` https://${mediaCdnHostname}` : ''}${process.env.NODE_ENV === 'development' ? ' https://images.unsplash.com' : ''}`,
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com data:",
              // openfreemap.org: MapLibre vector basemap — style JSON, vector tiles, glyph PBFs, sprite JSON.
              `connect-src 'self' https://${supabaseRef}.supabase.co wss://${supabaseRef}.supabase.co https://tiles.openfreemap.org`,
              "frame-ancestors 'none'",
              "worker-src blob:",  // required by react-dropzone and maplibre-gl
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
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(self)',
          },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
