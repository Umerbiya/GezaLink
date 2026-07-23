'use client';

import { useLocale } from 'next-intl';
import { useTransition } from 'react';
import { usePathname, useRouter } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { cn } from '@/lib/utils';

const LABELS: Record<string, string> = { en: 'EN', am: 'አማ' };

/**
 * Bilingual toggle. Uses the locale-aware navigation primitives so switching
 * preserves the current path and only swaps the locale prefix.
 */
export function LocaleSwitcher() {
  const active = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <div className="inline-flex items-center rounded-full border border-border p-0.5" role="group" aria-label="Language">
      {routing.locales.map((locale) => {
        const current = locale === active;
        return (
          <button
            key={locale}
            type="button"
            disabled={isPending || current}
            aria-current={current}
            onClick={() =>
              startTransition(() => {
                router.replace(pathname, { locale });
              })
            }
            className={cn(
              'rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
              current
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {LABELS[locale] ?? locale.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}
