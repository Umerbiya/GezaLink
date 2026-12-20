import type { NextConfig } from "next";
// Force Vercel redeployment after lockfile update
import { loadEnvConfig } from '@next/env';
import createNextIntlPlugin from 'next-intl/plugin';

// next-intl: point the plugin at the per-request config (locale + messages).
const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

const projectDir = process.cwd();
loadEnvConfig(projectDir);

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

// The origin presigned URLs point at (S7.1). Private objects (a message photo, a receipt, a verification document, an invoice PDF)
// are read and uploaded straight from the browser through a short-lived presigned URL on the R2 S3 endpoint
// (`packages/api/src/storage/r2.ts`: path-style, so the host is `R2_ENDPOINT`'s). Without it in `img-src` and `connect-src`
// the CSP blocks the inbox photo PUT and every receipt, evidence and message image. A build arg like the CDN host, because
// `headers()` is baked into the standalone build.
const presignOrigin = (() => {
  const raw = process.env.STORAGE_PRESIGN_ORIGIN || process.env.R2_ENDPOINT;
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
})();

// The origin of `apps/api` (dec-13 R5.3 finding F3). The browser opens an `EventSource` to `<api>/v1/events` (chat and inbox in real
// time, `hooks/use-realtime-topics.ts`) and calls the API's other endpoints with fetch; `connect-src 'self'` refused both, so the web
// inbox fell back to polling (about 20 s from send to display). A build arg like the CDN host: `headers()` is baked into the
// standalone build, and the hook itself reads the same variable.
const apiOrigin = (() => {
  const raw = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
})();

const nextConfig: NextConfig = {
  // Node standalone container (docs/api/migration-to-rest-api.md Phase 7) — emits
  // .next/standalone, a self-contained server bundle copied into the runtime image.
  output: 'standalone',
  // Server Actions default to a 1 MB body. The signed-Agreement photo (≤ 8 MB, taken
  // on a phone camera) and deal documents (≤ 10 MB) are posted through actions as
  // FormData, so the default silently rejected anything a real camera produces.
  experimental: {
    serverActions: { bodySizeLimit: '11mb' },
  },
  transpilePackages: ['@Gezalink/api', '@Gezalink/auth', '@Gezalink/core-sdk'],
  serverExternalPackages: [
    'pg',
    'pg-native',
    '@prisma/client',
    'prisma',
    '@Gezalink/database',
  ],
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
    // Lock down to known hosts — prevents open-proxy SSRF via /_next/image.
    remotePatterns: [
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
  // Retired public surfaces. The pages are deleted (v2 S1.3); an old bookmark, SMS or email still lands somewhere useful.
  // Retired admin routes have no redirect: `middleware.ts` answers them with a 404 for every role
  // (`REMOVED_ADMIN_PREFIXES`), and the pre-rewrite `/admin/leads` and `/admin/call-center` URLs now do the same.
  async redirects() {
    return [
      // The owner page became the lister dashboard (S3.5). Notification links of old builds still say /owner/<id>.
      { source: '/:locale(en|am)/owner', destination: '/:locale/dashboard', permanent: true },
      { source: '/:locale(en|am)/owner/:id', destination: '/:locale/dashboard/listings/:id/edit', permanent: false },
      // "My enquiries" (leads) and "My property requests" are gone with the requirement workflow.
      // S5.3: the v1 appointments screens became the viewings (spec engagement §3)
      { source: '/:locale(en|am)/appointments', destination: '/:locale/viewings', permanent: true },
      { source: '/:locale(en|am)/appointments/:id', destination: '/:locale/viewings', permanent: false },
      { source: '/:locale(en|am)/account/leads', destination: '/:locale/account', permanent: false },
      { source: '/:locale(en|am)/account/requests', destination: '/:locale/account', permanent: false },
      // Discounts become a sort on the listings page (removal-inventory §3; the sort itself arrives with Stage 3).
      { source: '/:locale(en|am)/discounts', destination: '/:locale/listings?sort=price_reduced', permanent: true },
      // Guest offers are gone (R3). A token in an old SMS or email lands on the marketplace.
      { source: '/:locale(en|am)/offer-confirm/:token*', destination: '/:locale/listings', permanent: false },
    ];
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
              // Production stays locked to the media CDN.
              `img-src 'self' blob: data: https://tiles.openfreemap.org${mediaCdnHostname ? ` https://${mediaCdnHostname}` : ''}${presignOrigin ? ` ${presignOrigin}` : ''}${process.env.NODE_ENV === 'development' ? ' https://images.unsplash.com' : ''}`,
              // Listing videos play from the media CDN (<video src>); without this they fall back to default-src 'self' and are blocked.
              `media-src 'self' blob:${mediaCdnHostname ? ` https://${mediaCdnHostname}` : ''}`,
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com data:",
              // openfreemap.org: MapLibre vector basemap — style JSON, vector tiles, glyph PBFs, sprite JSON.
              // the presign origin: a message photo is PUT straight to the private bucket (components/inbox/upload.ts)
              // the API origin: the real-time stream (EventSource) and the calls the browser makes to apps/api (F3)
              `connect-src 'self'${apiOrigin ? ` ${apiOrigin}` : ''} https://tiles.openfreemap.org${presignOrigin ? ` ${presignOrigin}` : ''}`,
              "frame-ancestors 'none'",
              // S7.1: no plugins, no <base> hijack, forms post only to this origin (Server Actions included)
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              // maplibre-gl starts its worker from /maplibre/ (same origin, see scripts/copy-maplibre-worker.mjs);
              // blob: stays for react-dropzone previews and maplibre's cross-origin fallback
              "worker-src 'self' blob:",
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
