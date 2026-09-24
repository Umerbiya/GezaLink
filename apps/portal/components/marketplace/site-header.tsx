'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { BrandIcon } from '@/components/brand/brand-icon';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { ThemeToggle } from '@/components/theme-toggle';
import { HeaderAuthButton } from '@/components/marketplace/header-auth-button';
import { NotificationsBell } from '@/components/marketplace/notifications-bell';
import { MobileNav } from '@/components/marketplace/mobile-nav';

/**
 * Frosted, sticky marketplace header. Always translucent-blurred so text stays
 * legible on every page; gains a border + shadow once the page scrolls.
 */
export function SiteHeader() {
  const nav = useTranslations('nav');
  const common = useTranslations('common');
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
  const links = [
    { href: '/listings?purpose=sale', label: nav('buy') },
    { href: '/listings?purpose=rent', label: nav('rent') },
    { href: '/discounts', label: nav('deals') },
    { href: '/map', label: nav('search') },
  ];

  return (
    <header
      className={cn(
        'sticky top-0 z-50 backdrop-blur-xl transition-all duration-300',
        scrolled ? 'border-b border-border bg-background/85 shadow-sm' : 'border-b border-transparent bg-background/60',
      )}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-1">
          <MobileNav
            items={[
              ...links,
              { href: '/owner', label: nav('listProperty') },
              { href: '/favorites', label: nav('savedHomes') },
            ]}
          />
          <Link href="/" className="flex items-center gap-2 text-xl font-bold tracking-tight" aria-label={common('homeLink')}>
            <BrandIcon variant="light" className="size-7 shrink-0 dark:hidden" />
            <BrandIcon variant="dark" className="size-7 shrink-0 hidden dark:block" />
            <span>Geza<span className="text-brand">link</span></span>
          </Link>
        </div>

        <nav className="hidden items-center gap-7 text-sm font-medium md:flex" aria-label={common('primaryNav')}>
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="text-muted-foreground transition-colors hover:text-foreground">
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-1 sm:gap-1.5">
          <Link
            href="/owner"
            className="hidden items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-3.5 py-2 text-sm font-semibold text-brand transition-colors hover:bg-brand/20 md:inline-flex"
          >
            <Plus className="size-4" strokeWidth={2.5} />
            {nav('listProperty')}
          </Link>
          <Link
            href="/favorites"
            className="hidden rounded-full px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground lg:inline"
          >
            {nav('savedHomes')}
          </Link>
          <NotificationsBell />
          <ThemeToggle />
          <LocaleSwitcher />
          <HeaderAuthButton
            signInLabel={nav('signUpLogin')}
            accountLabel={nav('account')}
          />
        </div>
      </div>
    </header>
  );
}
