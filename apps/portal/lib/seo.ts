import type { Metadata } from 'next';
import { routing } from '@/i18n/routing';

/** Absolute site origin for JSON-LD and canonical URLs. */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://gezalink.et';

/**
 * Canonical + hreflang alternates for a locale-less path (`''` for home,
 * `/listings`, …). One implementation so every public page emits the same shape.
 */
export function localeAlternates(locale: string, path: string): NonNullable<Metadata['alternates']> {
  return {
    canonical: `/${locale}${path}`,
    languages: {
      ...Object.fromEntries(routing.locales.map((l) => [l, `/${l}${path}`])),
      'x-default': `/${routing.defaultLocale}${path}`,
    },
  };
}

/**
 * Personalised or session-scoped pages (account, offers, viewings, saved items)
 * have nothing for a crawler and must not be indexed.
 */
export const PRIVATE_ROBOTS: Metadata['robots'] = { index: false, follow: false };

/** `Page title · Gezalink` — the root layout has no title template. */
export function pageTitle(title: string): string {
  return `${title} · Gezalink`;
}
