'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Heart, Menu, Plus, Search, UserRound } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { BrandIcon } from '@/components/brand/brand-icon';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { ThemeToggle } from '@/components/theme-toggle';
import { useAuthStore } from '@/stores/auth';

export type NavItem = { href: string; label: string; active?: boolean };

/**
 * Slide-in navigation drawer for small screens. Links close the drawer on tap.
 * It also carries the controls the header drops below `sm` (language, theme),
 * plus the personal shortcuts, so nothing in the desktop header is unreachable
 * on a phone.
 */
export function MobileNav({ items }: { items: NavItem[] }) {
  const t = useTranslations('common');
  const nav = useTranslations('nav');
  const userId = useAuthStore((s) => s.userId);
  const [open, setOpen] = useState(false);

  const personal = [
    { href: '/owner', label: nav('listProperty'), icon: Plus },
    { href: '/favorites', label: nav('savedHomes'), icon: Heart },
    { href: '/saved-searches', label: nav('savedSearches'), icon: Search },
    ...(userId ? [{ href: '/account', label: nav('account'), icon: UserRound }] : []),
  ];

  const linkClass = (active?: boolean) =>
    cn(
      'flex items-center gap-3 rounded-xl px-3 py-3 text-base font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      active ? 'bg-brand-light text-brand' : 'text-foreground hover:bg-muted',
    );

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={t('openMenu')}
        className="grid size-10 place-items-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
      >
        <Menu className="size-5" aria-hidden />
      </SheetTrigger>
      <SheetContent side="left" className="flex w-[min(20rem,85vw)] flex-col gap-0 p-0">
        <SheetHeader className="border-b border-border px-5 py-4 text-left">
          <SheetTitle className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <BrandIcon variant="light" className="size-6 shrink-0 dark:hidden" />
            <BrandIcon variant="dark" className="hidden size-6 shrink-0 dark:block" />
            <span>
              Geza<span className="text-brand">link</span>
            </span>
          </SheetTitle>
        </SheetHeader>

        <nav className="flex-1 overflow-y-auto p-3" aria-label={t('primaryNav')}>
          <ul className="space-y-0.5">
            {items.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => setOpen(false)}
                  aria-current={item.active ? 'page' : undefined}
                  className={linkClass(item.active)}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
          <ul className="mt-3 space-y-0.5 border-t border-border pt-3">
            {personal.map((item) => (
              <li key={item.href}>
                <Link href={item.href} onClick={() => setOpen(false)} className={linkClass()}>
                  <item.icon className="size-5 text-muted-foreground" aria-hidden />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-4">
          <LocaleSwitcher />
          <ThemeToggle className="rounded-full" />
        </div>
      </SheetContent>
    </Sheet>
  );
}
