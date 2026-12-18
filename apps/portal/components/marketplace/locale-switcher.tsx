'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Globe } from 'lucide-react';
import { usePathname } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

/** Autonyms: each language is named in itself, so a visitor who cannot read the current one can still find theirs. */
const NAMES: Record<string, string> = { en: 'English', am: 'አማርኛ' };
const SHORT: Record<string, string> = { en: 'EN', am: 'አማ' };

/**
 * Language menu: a globe button that opens "English / አማርኛ". The items are real `<a>` links (full
 * navigation) rather than a client transition: switching locale re-renders the root `[locale]`
 * layout, and a client re-render would make next-themes re-render its inline anti-flicker <script>
 * (a benign but noisy React 19 warning). A full document load renders that script server-side once,
 * and the links are crawlable.
 *
 * The query string is read from `window.location` when the menu opens, not from `useSearchParams`:
 * that hook would opt the whole header out of static rendering (audit C-16). The items only mount
 * once the menu is open, so there is no hydration mismatch to worry about.
 */
export function LocaleSwitcher({ className }: { className?: string }) {
  const t = useTranslations('common');
  const active = useLocale();
  const pathname = usePathname(); // locale-stripped
  const [search, setSearch] = useState('');

  return (
    <DropdownMenu onOpenChange={(open) => open && setSearch(window.location.search)}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            aria-label={`${t('language')}: ${NAMES[active] ?? active}`}
            className={cn('h-10 gap-1.5 rounded-full px-2.5 lg:h-9 text-xs font-semibold text-muted-foreground hover:text-foreground', className)}
          />
        }
      >
        <Globe className="size-[18px]" aria-hidden />
        <span aria-hidden>{SHORT[active] ?? active.toUpperCase()}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40">
        {routing.locales.map((locale) => {
          const current = locale === active;
          return (
            <DropdownMenuItem
              key={locale}
              className="min-h-10 px-3 text-sm"
              render={
                <a
                  href={`/${locale}${pathname}${search}`}
                  hrefLang={locale}
                  lang={locale}
                  aria-current={current ? 'true' : undefined}
                />
              }
            >
              <span className="flex-1">{NAMES[locale] ?? locale}</span>
              {current ? <Check className="size-4 text-brand-text" aria-hidden /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
