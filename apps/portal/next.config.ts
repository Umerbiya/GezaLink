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
  // Pre-rewrite CRM links (docs/new/workflow_diagnosis.md §8.2, stage-3.md Phase 3.1).
  // Old notification deep links and bookmarks keep working: each retired detail route
  // lands on /admin/legacy/<source_table>/<id>, which resolves the id through
  // `legacy_record_map` to the requirement or inquiry it became. The first
  // segment is the next-intl locale. `permanent: false` — the mapping can change
  // (a record can be re-linked), and a cached 308 would pin the old answer.
  //
  // Only the four shapes that existed as detail routes are listed. The bare
  // `/admin/call-center/:uuid` is the contact-attempt detail; it is constrained
  // to a UUID so it cannot swallow `/admin/call-center/overview` and friends while
  // those list pages still exist.
  async redirects() {
    const uuid = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
    return [
      // Phase 3.7 renamed the customer's "My enquiries" (leads) to "My property requests".
      { source: '/:locale(en|am)/account/leads', destination: '/:locale/account', permanent: false },
      // v2 S1.1: the customer-requirement surfaces are hidden. The pages stay in the tree until S1.3 deletes them, but nothing reaches them.
      { source: '/:locale(en|am)/account/requests', destination: '/:locale/account', permanent: false },
      // Discounts become a sort on the listings page (removal-inventory §3; the sort itself arrives with Stage 3).
      { source: '/:locale(en|am)/discounts', destination: '/:locale/listings?sort=price_reduced', permanent: true },
      // Guest offers are gone (R3). A token in an old SMS or email lands on the marketplace.
      { source: '/:locale(en|am)/offer-confirm/:token*', destination: '/:locale/listings', permanent: false },
      // The retired leads list (Phase 3.4 deleted it): the admin home routes each role onward.
      { source: '/:locale(en|am)/admin/leads', destination: '/:locale/admin', permanent: false },
      { source: '/:locale(en|am)/admin/leads/:id', destination: '/:locale/admin/legacy/leads/:id', permanent: false },
      { source: '/:locale(en|am)/admin/call-center/lead/:id', destination: '/:locale/admin/legacy/leads/:id', permanent: false },
      { source: '/:locale(en|am)/admin/call-center/requests/:id', destination: '/:locale/admin/legacy/property_requests/:id', permanent: false },
      { source: `/:locale(en|am)/admin/call-center/:id(${uuid})`, destination: '/:locale/admin/legacy/contact_attempts/:id', permanent: false },
      // Phase 3.2 deleted the call-center list pages. The two that moved go to their
      // new homes; every other one (queues, hub tabs, callbacks, ghost, offers,
      // tasks, interactions, customers) was one of the intake desk's views, and the
      // intake home is where that work lives now. Order matters: the specific
      // moves precede the catch-all, and `:path*` also matches the bare
      // `/admin/call-center`.
      { source: '/:locale(en|am)/admin/call-center/lister-verification', destination: '/:locale/admin/lister-verification', permanent: false },
      { source: '/:locale(en|am)/admin/call-center/settings', destination: '/:locale/admin/intake/settings', permanent: false },
      { source: '/:locale(en|am)/admin/call-center/:path*', destination: '/:locale/admin/intake', permanent: false },
      // Phase 3.6 replaced the two lead-era reports with the workflow ones.
      { source: '/:locale(en|am)/admin/reports/leads-funnel', destination: '/:locale/admin/reports/requirements', permanent: false },
      { source: '/:locale(en|am)/admin/reports/call-center', destination: '/:locale/admin/reports/intake', permanent: false },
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
              `img-src 'self' blob: data: https://tiles.openfreemap.org${mediaCdnHostname ? ` https://${mediaCdnHostname}` : ''}${process.env.NODE_ENV === 'development' ? ' https://images.unsplash.com' : ''}`,
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com data:",
              // openfreemap.org: MapLibre vector basemap — style JSON, vector tiles, glyph PBFs, sprite JSON.
              `connect-src 'self' https://tiles.openfreemap.org`,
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
