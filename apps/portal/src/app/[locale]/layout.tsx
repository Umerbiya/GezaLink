import type { Metadata } from 'next';
import { Inter, Noto_Sans_Ethiopic, Spline_Sans } from 'next/font/google';
import '../globals.css';
import { cn } from '@/lib/utils';
import { ThemeProvider } from '@/components/theme-provider';
import { Providers } from '@/components/providers';
import { NextIntlClientProvider, hasLocale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { routing } from '@/i18n/routing';

// Base face: the admin dashboard and everything outside `.marketplace`. `preload: false`
// because the public site never renders it (`.marketplace` swaps `--font-sans` to the
// display face), so public pages must not fetch a second Latin family; admin text still
// loads it on first use, with Next's size-adjusted fallback keeping the swap invisible.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', preload: false });
// The one Latin face of the public marketplace (applied via the `.marketplace` scope).
const splineSans = Spline_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-display',
});
// Amharic glyph coverage. preload:false — only `am` pages fall back to it
// (via the `html:lang(am)` rule in globals.css), so English pages don't pay for it.
const notoEthiopic = Noto_Sans_Ethiopic({
  weight: ['400', '500', '700'],
  variable: '--font-ethiopic',
  preload: false,
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://gezalink.et'),
  title: 'Gezalink',
  description: "Ethiopia's trusted property marketplace",
  // Favicon + apple-touch-icon are wired automatically from the brand assets at
  // `src/app/icon.svg` and `src/app/apple-icon.png` (Next.js file conventions).
};

/**
 * Root layout for the unified app. With every route nested under `[locale]`,
 * this is the topmost layout and owns <html>/<body> (per the Next.js i18n
 * guide — the root layout may be nested in `app/[lang]`). It wraps both the
 * public marketplace and the admin surface with the theme, client i18n, and
 * TanStack Query providers.
 */
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  setRequestLocale(locale);

  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={cn('font-sans', inter.variable, splineSans.variable, notoEthiopic.variable)}
    >
      <body className={`${inter.className} bg-background text-foreground antialiased`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <NextIntlClientProvider>
            <Providers>{children}</Providers>
          </NextIntlClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
