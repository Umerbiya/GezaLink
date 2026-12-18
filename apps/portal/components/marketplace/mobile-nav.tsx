'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Building2, CircleHelp, Heart, Menu, Plus, Search, UserRound } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link, useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { BrandIcon } from '@/components/brand/brand-icon';
import { BrandWordmark } from '@/components/brand/brand-wordmark';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { ThemeToggle } from '@/components/theme-toggle';
import { useActiveNavHref } from '@/components/marketplace/use-active-nav';
import type { HeaderNavItem } from '@/components/marketplace/nav-links';
import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';

const linkClass = (active?: boolean) =>
  cn(
    'flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-base font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
    active ? 'bg-secondary text-brand-text' : 'text-foreground hover:bg-muted',
  );

/**
 * The browse links with the current page highlighted. A separate component because it reads
 * `useSearchParams`; the sheet only mounts its content once opened, so that never runs during the
 * static render of the header.
 */
function DrawerBrowseLinks({ items, onNavigate }: { items: HeaderNavItem[]; onNavigate: () => void }) {
  const activeHref = useActiveNavHref(items);
  return (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li key={item.href}>
          <Link
            href={item.href}
            onClick={onNavigate}
            aria-current={item.href === activeHref ? 'page' : undefined}
            className={linkClass(item.href === activeHref)}
          >
            {item.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function DrawerSearch({ onDone }: { onDone: () => void }) {
  const t = useTranslations('listings');
  const router = useRouter();
  const [value, setValue] = useState('');

  return (
    <form
      role="search"
      className="relative"
      onSubmit={(e) => {
        e.preventDefault();
        const q = value.trim();
        router.push({ pathname: '/listings', query: q ? { q } : {} });
        onDone();
      }}
    >
      <Search className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={t('searchAria')}
        placeholder={t('searchPlaceholder')}
        enterKeyHint="search"
        className="h-11 rounded-full bg-card pl-10 pr-4 text-base"
      />
    </form>
  );
}

/**
 * Slide-in navigation drawer for small screens. Links close the drawer on tap.
 * It also carries the controls the header drops below `sm` (language, theme),
 * plus search, the personal shortcuts and, for guests, a sign-in button, so
 * nothing in the desktop header is unreachable on a phone.
 */
export function MobileNav({ items }: { items: HeaderNavItem[] }) {
  const t = useTranslations('common');
  const nav = useTranslations('nav');
  const auth = useTranslations('auth');
  const userId = useAuthStore((s) => s.userId);
  const ready = useAuthStore((s) => s.ready);
  const openModal = useAuthModalStore((s) => s.openModal);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  const personal = [
    { href: '/dashboard', label: nav('listProperty'), icon: Plus },
    { href: '/favorites', label: nav('savedHomes'), icon: Heart },
    { href: '/saved-searches', label: nav('savedSearches'), icon: Search },
    { href: '/agencies', label: nav('agencies'), icon: Building2 },
    { href: '/help', label: nav('help'), icon: CircleHelp },
    ...(userId ? [{ href: '/account', label: nav('account'), icon: UserRound }] : []),
  ];

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={t('openMenu')}
        className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'size-10 rounded-full lg:hidden')}
      >
        <Menu className="size-5" aria-hidden />
      </SheetTrigger>
      <SheetContent side="left" closeLabel={t('close')} className="flex w-[min(20rem,85vw)] flex-col gap-0 p-0">
        <SheetHeader className="border-b border-border px-5 py-4 text-left">
          <SheetTitle className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <BrandIcon variant="light" className="size-6 shrink-0 dark:hidden" />
            <BrandIcon variant="dark" className="hidden size-6 shrink-0 dark:block" />
            <BrandWordmark />
          </SheetTitle>
        </SheetHeader>

        <div className="space-y-3 border-b border-border p-3">
          <DrawerSearch onDone={close} />
          {ready && !userId ? (
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-11 rounded-full text-base font-semibold"
                onClick={() => {
                  close();
                  openModal({ reason: auth('signInReasonDefault'), mode: 'signin' });
                }}
              >
                {nav('logIn')}
              </Button>
              <Button
                type="button"
                className="h-11 rounded-full text-base font-semibold hover:bg-brand-dark"
                onClick={() => {
                  close();
                  openModal({ reason: auth('signInReasonDefault'), mode: 'register' });
                }}
              >
                {nav('signUp')}
              </Button>
            </div>
          ) : null}
        </div>

        <nav className="flex-1 overflow-y-auto p-3" aria-label={t('primaryNav')}>
          <DrawerBrowseLinks items={items} onNavigate={close} />
          <ul className="mt-3 space-y-0.5 border-t border-border pt-3">
            {personal.map((item) => (
              <li key={item.href}>
                <Link href={item.href} onClick={close} className={linkClass()}>
                  <item.icon className="size-5 text-muted-foreground" aria-hidden />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-4">
          <LocaleSwitcher />
          <ThemeToggle className="size-10 rounded-full" />
        </div>
      </SheetContent>
    </Sheet>
  );
}
