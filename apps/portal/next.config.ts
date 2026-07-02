import type { NextConfig } from "next";
// Force Vercel redeployment after lockfile update
import { loadEnvConfig } from '@next/env';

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

const nextConfig: NextConfig = {
  transpilePackages: ['@kiraylink/api'],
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
              `img-src 'self' blob: data: https://${supabaseRef}.supabase.co https://*.tile.openstreetmap.org`,
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com data:",
              `connect-src 'self' https://${supabaseRef}.supabase.co wss://${supabaseRef}.supabase.co`,
              "frame-ancestors 'none'",
              "worker-src blob:",  // required by react-dropzone and leaflet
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

export default nextConfig;
