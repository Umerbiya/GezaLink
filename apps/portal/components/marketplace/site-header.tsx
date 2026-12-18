import { getTranslations } from 'next-intl/server';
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
 * Sticky marketplace header, `--header-h` (56px) tall. A server component: the brand, the nav links,
 * "List property" and the client islands (drawer, saved homes, bell, theme, language, auth) are all in
 * the server HTML, so a static or ISR page ships a working header before any JavaScript runs (audit
 * C-16). Only the scroll shadow (`HeaderShell`) and the active-link highlight (`HeaderNav`) need the
 * client.
 *
 * Two groups: brand + browse links on the left, tools + account on the right. The right side is a
 * hierarchy: one filled button (Sign up), one outlined (List property), everything else quiet.
 *
 * What shows where (every control has a home at every width; nothing is unreachable):
 *   < sm      menu · logo · inbox · bell · sign up          theme, language, saved homes, list property live in the drawer
 *   sm – lg   menu · logo · inbox · bell · theme · language · sign up (or account)
 *   ≥ lg      logo · nav | list property · heart · inbox · bell · theme · language · log in · sign up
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
      <div className="mx-auto flex h-(--header-h) max-w-7xl items-center gap-2 px-4 sm:px-6 lg:px-8">
        {/* Left: brand, then the browse links right beside it. */}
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
          <HeaderNav items={items} label={common('primaryNav')} />
        </div>

        {/* Right: tools, then the account actions. */}
        <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          <Link
            href="/dashboard"
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'mr-1 hidden h-9 rounded-full border-primary/40 px-4 text-sm font-semibold text-brand-text hover:bg-secondary hover:text-brand-text lg:inline-flex',
            )}
          >
            {nav('listProperty')}
          </Link>
          <span className="mx-1 hidden h-5 w-px bg-border lg:block" aria-hidden />
          <SavedHomesLink className="hidden lg:inline-flex" />
          <InboxLink />
          <NotificationsBell />
          <ThemeToggle className="hidden size-10 rounded-full sm:inline-flex lg:size-9" />
          <LocaleSwitcher className="hidden sm:inline-flex" />
          <HeaderAuthButton
            logInLabel={nav('logIn')}
            signUpLabel={nav('signUp')}
            accountLabel={nav('account')}
          />
        </div>
      </div>
    </HeaderShell>
  );
}
