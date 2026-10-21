'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { usePathname } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { cn } from '@/lib/utils';

const LABELS: Record<string, string> = { en: 'EN', am: 'አማ' };

/**
 * Bilingual toggle. Uses real `<a>` links (full navigation) rather than a client
 * transition: switching locale re-renders the root `[locale]` layout, and a
 * client re-render would make next-themes re-render its inline anti-flicker
 * <script> (a benign but noisy React 19 warning). A full document load renders
 * that script server-side once — clean console — and the links are crawlable.
 */
export function LocaleSwitcher() {
  const t = useTranslations('common');
  const active = useLocale();
  const pathname = usePathname(); // locale-stripped
  const searchParams = useSearchParams();
  const qs = searchParams.toString();
  const suffix = qs ? `?${qs}` : '';

  return (
    <div className="inline-flex items-center rounded-full border border-border bg-card p-0.5" role="group" aria-label={t('language')}>
      {routing.locales.map((locale) => {
        const current = locale === active;
        return (
          <a
            key={locale}
            href={`/${locale}${pathname}${suffix}`}
            hrefLang={locale}
            lang={locale}
            aria-current={current ? 'true' : undefined}
            className={cn(
              'rounded-full px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              current
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {LABELS[locale] ?? locale.toUpperCase()}
          </a>
        );
      })}
    </div>
  );
}
