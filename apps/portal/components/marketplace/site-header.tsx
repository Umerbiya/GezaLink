'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { BrandIcon } from '@/components/brand/brand-icon';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { ThemeToggle } from '@/components/theme-toggle';
import { HeaderAuthButton } from '@/components/marketplace/header-auth-button';
import { NotificationsBell } from '@/components/marketplace/notifications-bell';
import { MobileNav, type NavItem } from '@/components/marketplace/mobile-nav';

/**
 * Frosted, sticky marketplace header. Always translucent-blurred so text stays
 * legible on every page; gains a border + shadow once the page scrolls.
 *
 * Below `sm` the theme toggle and language switcher move into the drawer, so the
 * bar fits at 320px (menu · logo · bell · auth).
 */
export function SiteHeader() {
  const nav = useTranslations('nav');
  const common = useTranslations('common');
  const pathname = usePathname(); // locale-stripped
  const purpose = useSearchParams().get('purpose');
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Browse/discovery links. "List property" is deliberately kept out of this
  // row — it's an action (create a listing, for sale *or* rent), not a filter,
  // so it gets a distinct CTA button in the action cluster below.
  const links: (NavItem & { active: boolean })[] = [
    { href: '/listings?purpose=sale', label: nav('buy'), active: pathname === '/listings' && purpose === 'sale' },
    { href: '/listings?purpose=rent', label: nav('rent'), active: pathname === '/listings' && purpose === 'rent' },
    { href: '/discounts', label: nav('deals'), active: pathname === '/discounts' },
    { href: '/map', label: nav('map'), active: pathname === '/map' },
  ];

  return (
    <header
      className={cn(
        'sticky top-0 z-50 backdrop-blur-xl transition-[background-color,border-color,box-shadow] duration-300',
        scrolled ? 'border-b border-border bg-background/85 shadow-sm' : 'border-b border-transparent bg-background/60',
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        {common('skipToContent')}
      </a>
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-1">
          <MobileNav items={links} />
          <Link
            href="/"
            className="flex items-center gap-2 rounded-lg text-xl font-bold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={common('homeLink')}
          >
            <BrandIcon variant="light" className="size-7 shrink-0 dark:hidden" />
            <BrandIcon variant="dark" className="hidden size-7 shrink-0 dark:block" />
            <span className="hidden min-[360px]:inline">
              Geza<span className="text-brand">link</span>
            </span>
          </Link>
        </div>

        <nav className="hidden items-center gap-1 text-sm font-medium md:flex" aria-label={common('primaryNav')}>
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={l.active ? 'page' : undefined}
              className={cn(
                'relative rounded-full px-3.5 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                l.active ? 'bg-brand-light text-brand' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <Link
            href="/owner"
            className="hidden h-9 items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-3.5 text-sm font-semibold text-brand transition-colors hover:bg-brand/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex"
          >
            <Plus className="size-4" strokeWidth={2.5} aria-hidden />
            {nav('listProperty')}
          </Link>
          <Link
            href="/favorites"
            aria-current={pathname === '/favorites' ? 'page' : undefined}
            className="hidden rounded-full px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring xl:inline"
          >
            {nav('savedHomes')}
          </Link>
          <NotificationsBell />
          <ThemeToggle className="hidden rounded-full sm:inline-flex" />
          <div className="hidden sm:block">
            <LocaleSwitcher />
          </div>
          <HeaderAuthButton signInLabel={nav('signUpLogin')} accountLabel={nav('account')} />
        </div>
      </div>
    </header>
  );
}
