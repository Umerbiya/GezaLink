import { defineRouting } from 'next-intl/routing';

/**
 * Single source of truth for locale routing across the unified portal.
 * Both the public marketplace (`/[locale]/(public)/…`) and the admin surface
 * (`/[locale]/admin/…`) share this config. `localePrefix: 'always'` keeps the
 * locale segment present on every URL (SEO hreflang + unambiguous routing).
 */
export const routing = defineRouting({
  locales: ['en', 'am'] as const,
  defaultLocale: 'en',
  localePrefix: 'always',
});

export type AppLocale = (typeof routing.locales)[number];
