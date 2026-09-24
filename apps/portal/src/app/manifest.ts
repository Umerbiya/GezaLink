import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'GezaLink — Property Marketplace',
    short_name: 'GezaLink',
    description: "Ethiopia's trusted, Karta-verified property marketplace.",
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0e7a57',
    lang: 'en',
    icons: [
      { src: '/brand/icon-brand.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-1024.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-maskable.png', sizes: '1254x1254', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
