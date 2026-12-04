import { getTranslations } from 'next-intl/server';
import { Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { BrandIcon } from '@/components/brand/brand-icon';
import { BrandWordmark } from '@/components/brand/brand-wordmark';
import { HeaderShell } from '@/components/marketplace/header-shell';
import { HeaderNav, type HeaderNavItem } from '@/components/marketplace/header-nav';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { ThemeToggle } from '@/components/theme-toggle';
import { HeaderAuthButton } from '@/components/marketplace/header-auth-button';
import { InboxLink } from '@/components/marketplace/inbox-link';
import { NotificationsBell } from '@/components/marketplace/notifications-bell';
import { SavedHomesLink } from '@/components/marketplace/saved-homes-link';
import { MobileNav } from '@/components/marketplace/mobile-nav';
import { cn } from '@/lib/utils';

/**
 * Sticky marketplace header. A server component: the brand, the nav links, "List property" and the
 * client islands (drawer, saved homes, bell, theme, language, auth) are all in the server HTML, so a
 * static or ISR page ships a working header before any JavaScript runs (audit C-16). Only the scroll
 * shadow (`HeaderShell`) and the active-link highlight (`HeaderNav`) need the client.
 *
 * What shows where (every control has a home at every width; nothing is unreachable):
 *   < sm      menu · logo · bell · sign-in (icon)         theme + language live in the drawer
 *   sm – md   menu · logo · theme · language · bell · sign-in (label)
 *   md – lg   logo · nav · [+] · heart · bell · theme · language · sign-in (icon)
 *   ≥ lg      logo · nav · List property · heart · bell · theme · language · sign-in (label)
 */
export async function SiteHeader() {
  const nav = await getTranslations('nav');
  const common = await getTranslations('common');

  // Browse/discovery links. "List property" is deliberately kept out of this row: it's an action
  // (create a listing, for sale *or* rent), not a filter, so it gets its own button in the cluster.
  const items: HeaderNavItem[] = [
    { href: '/listings?purpose=sale', label: nav('buy'), pathname: '/listings', purpose: 'sale' },
    { href: '/listings?purpose=rent', label: nav('rent'), pathname: '/listings', purpose: 'rent' },
    { href: '/map', label: nav('map'), pathname: '/map' },
  ];

  return (
    <HeaderShell>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-10 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        {common('skipToContent')}
      </a>
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-1">
          <MobileNav items={items} />
          <Link
            href="/"
            className="flex items-center gap-2 rounded-lg text-xl font-bold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            aria-label={common('homeLink')}
          >
            <BrandIcon variant="light" className="size-7 shrink-0 dark:hidden" />
            <BrandIcon variant="dark" className="hidden size-7 shrink-0 dark:block" />
            <BrandWordmark className="hidden min-[360px]:inline" />
          </Link>
        </div>

        <HeaderNav items={items} label={common('primaryNav')} />

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <Link
            href="/dashboard"
            className={cn(
              buttonVariants({ variant: 'secondary' }),
              'hidden size-10 rounded-full p-0 text-sm font-semibold md:inline-flex lg:size-auto lg:h-10 lg:gap-1.5 lg:px-4',
            )}
          >
            <Plus className="size-4" strokeWidth={2.5} aria-hidden />
            <span className="sr-only lg:not-sr-only">{nav('listProperty')}</span>
          </Link>
          <SavedHomesLink className="hidden md:inline-flex" />
          <InboxLink />
          <NotificationsBell />
          <ThemeToggle className="hidden size-10 rounded-full sm:inline-flex" />
          <LocaleSwitcher className="hidden sm:inline-flex" />
          <HeaderAuthButton signInLabel={nav('signUpLogin')} accountLabel={nav('account')} />
        </div>
      </div>
    </HeaderShell>
  );
}
