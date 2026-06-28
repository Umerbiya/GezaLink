import type { Metadata } from 'next';
import { Inter, Noto_Sans_Ethiopic } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { routing } from '../../i18n/routing';

import 'leaflet/dist/leaflet.css';
import '../globals.css';
import { Navbar } from '../../components/global/navbar';
import { Footer } from '../../components/global/footer';
import { MobileBottomNav } from '../../components/global/mobile-bottom-nav';
import { getServerSession } from '@kiraylink/api/auth';
import { prisma } from '@kiraylink/database';
import { Providers } from '../../components/global/providers';
import { GuestFavoritesSync } from '../../components/auth/GuestFavoritesSync';
import { Analytics } from '@vercel/analytics/react';

/* ── Fonts ────────────────────────────────────────────────────────────────── */

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const notoSansEthiopic = Noto_Sans_Ethiopic({
  subsets: ['ethiopic'],
  variable: '--font-ethiopic',
  display: 'swap',
});

/* ── Site-wide Metadata ───────────────────────────────────────────────────── */

export const metadata: Metadata = {
  title: {
    default: 'KirayLink — Property Marketplace in Addis Ababa',
    template: '%s | KirayLink',
  },
  description:
    'Discover verified apartments, houses, and commercial spaces for rent and sale across Addis Ababa. KirayLink connects owners, brokers, and renters with trust.',
  keywords: [
    'Ethiopia real estate',
    'Addis Ababa apartments',
    'KirayLink',
    'rent apartment Bole',
    'houses for sale Addis Ababa',
    'property broker Ethiopia',
  ],
  metadataBase: new URL('https://kiraylink.com'),
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: 'https://kiraylink.com',
    siteName: 'KirayLink',
  },
  robots: {
    index: true,
    follow: true,
  },
};

/* ── Root Layout ──────────────────────────────────────────────────────────── */

export default async function RootLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  // Ensure that the incoming `locale` is valid
  if (!routing.locales.includes(locale as any)) {
    notFound();
  }

  // Providing all messages to the client
  // side is the easiest way to get started
  const messages = await getMessages();

  const { data: session } = await getServerSession();
  let userProfile = null;

  if (session?.user) {
    userProfile = await prisma.profile.findUnique({
      where: { id: session.user.id },
      select: { id: true, full_name: true, role: true },
    });
  }

  return (
    <html lang={locale} className={`${inter.variable} ${notoSansEthiopic.variable}`}>
      <body className="flex min-h-screen flex-col bg-slate-50 text-slate-900 antialiased">
        <NextIntlClientProvider messages={messages}>
          <Providers>
            <GuestFavoritesSync isAuthenticated={!!session?.user} />
            <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:z-[9999] focus:p-4 focus:bg-white focus:text-indigo-600 focus:font-bold">
              Skip to content
            </a>
            <Navbar user={userProfile} />
            <main id="main-content" className="flex-1 pb-16 md:pb-0">{children}</main>
            <Footer />
            <MobileBottomNav />
            <Analytics />
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
