'use client';

import { useEffect, useRef } from 'react';
import { LayoutGrid, Home, Tag, Calendar, Heart, Search, Bell, BellRing, User, Crown, ReceiptText, Inbox, CalendarCheck, BarChart3, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const ITEMS: { href: string; labelKey: string; icon: LucideIcon; exact?: boolean; excludes?: string[] }[] = [
  { href: '/account', labelKey: 'navOverview', icon: LayoutGrid, exact: true },
  { href: '/dashboard', labelKey: 'navMyListings', icon: Home, excludes: ['/dashboard/plan', '/dashboard/invoices', '/dashboard/analytics'] },
  { href: '/dashboard/analytics', labelKey: 'navAnalytics', icon: BarChart3 },
  { href: '/dashboard/plan', labelKey: 'navMyPlan', icon: Crown },
  { href: '/dashboard/invoices', labelKey: 'navInvoices', icon: ReceiptText },
  { href: '/offers', labelKey: 'navOffers', icon: Tag, excludes: ['/offers/received'] },
  { href: '/offers/received', labelKey: 'navOffersReceived', icon: Inbox },
  { href: '/viewings', labelKey: 'navViewings', icon: Calendar, excludes: ['/viewings/received'] },
  { href: '/viewings/received', labelKey: 'navViewingsReceived', icon: CalendarCheck },
  { href: '/notifications', labelKey: 'navNotifications', icon: Bell },
  { href: '/account/notifications', labelKey: 'navNotificationSettings', icon: BellRing },
  { href: '/favorites', labelKey: 'navSavedHomes', icon: Heart },
  { href: '/saved-searches', labelKey: 'navSavedSearches', icon: Search },
  { href: '/account/profile', labelKey: 'navProfile', icon: User },
];

/**
 * Account navigation: a horizontally scrolling row on small screens (edge-faded so it reads as
 * scrollable) and a vertical list in the desktop sidebar. These are page links, not panels, so
 * it stays a `nav` with `aria-current="page"` rather than `Tabs` (a tablist promises panels and
 * arrow-key roving that navigation does not have). The current item is scrolled into view on
 * load so "Profile" is not hidden off the right edge.
 */
export function AccountNav({ offersEnabled = true, viewingsEnabled = true }: { offersEnabled?: boolean; viewingsEnabled?: boolean }) {
  const t = useTranslations('account');
  const pathname = usePathname(); // locale-stripped
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [pathname]);

  return (
    <nav aria-label={t('accountLabel')}>
      <ul
        ref={listRef}
        className="-mx-1 flex gap-1 overflow-x-auto px-1 [mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)] [scrollbar-width:none] lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:[mask-image:none] [&::-webkit-scrollbar]:hidden"
      >
        {ITEMS.filter((item) => (offersEnabled || !item.href.startsWith('/offers')) && (viewingsEnabled || !item.href.startsWith('/viewings'))).map((item) => {
          const active =
            (item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`)) &&
            !item.excludes?.some((x) => pathname === x || pathname.startsWith(`${x}/`));
          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'md' }),
                  'w-full justify-start gap-2.5 px-3 font-medium',
                  active
                    ? 'bg-brand-light text-brand-text hover:bg-brand-light hover:text-brand-text dark:hover:bg-brand-light'
                    : 'text-muted-foreground',
                )}
              >
                <item.icon aria-hidden />
                {t(item.labelKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
