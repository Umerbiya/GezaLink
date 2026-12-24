'use client';

import { useEffect, useRef } from 'react';
import { LayoutGrid, Home, Tag, Calendar, Heart, Search, Bell, BellRing, User, ShieldCheck, Crown, ReceiptText, ShoppingBag, Inbox, CalendarCheck, BarChart3, MessageSquare, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { unreadBadgeText } from '@Gezalink/core-sdk/messaging';
import { Link, usePathname } from '@/i18n/navigation';
import { useInboxUnread } from '@/hooks/use-inbox-unread';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { visibleAccountGroups, type AccountHref } from '@/lib/account-links';

const ITEMS: Record<AccountHref, { labelKey: string; icon: LucideIcon; exact?: boolean; excludes?: string[] }> = {
  '/account': { labelKey: 'navOverview', icon: LayoutGrid, exact: true },
  '/inbox': { labelKey: 'navInbox', icon: MessageSquare },
  '/dashboard': { labelKey: 'navMyListings', icon: Home, excludes: ['/dashboard/plan', '/dashboard/orders', '/dashboard/invoices', '/dashboard/analytics'] },
  '/dashboard/analytics': { labelKey: 'navAnalytics', icon: BarChart3 },
  '/dashboard/plan': { labelKey: 'navMyPlan', icon: Crown },
  '/dashboard/orders': { labelKey: 'navOrders', icon: ShoppingBag },
  '/dashboard/invoices': { labelKey: 'navInvoices', icon: ReceiptText },
  '/offers': { labelKey: 'navOffers', icon: Tag, excludes: ['/offers/received'] },
  '/offers/received': { labelKey: 'navOffersReceived', icon: Inbox },
  '/viewings': { labelKey: 'navViewings', icon: Calendar, excludes: ['/viewings/received'] },
  '/viewings/received': { labelKey: 'navViewingsReceived', icon: CalendarCheck },
  '/notifications': { labelKey: 'navNotifications', icon: Bell },
  '/account/notifications': { labelKey: 'navNotificationSettings', icon: BellRing },
  '/favorites': { labelKey: 'navSavedHomes', icon: Heart },
  '/saved-searches': { labelKey: 'navSavedSearches', icon: Search },
  '/account/profile': { labelKey: 'navProfile', icon: User },
  '/account/verification': { labelKey: 'navVerification', icon: ShieldCheck },
};

/**
 * Account navigation: a horizontally scrolling row on small screens (edge-faded so it reads as
 * scrollable) and a vertical list in the desktop sidebar. These are page links, not panels, so
 * it stays a `nav` with `aria-current="page"` rather than `Tabs` (a tablist promises panels and
 * arrow-key roving that navigation does not have). The current item is scrolled into view on
 * load so "Profile" is not hidden off the right edge.
 */
export function AccountNav({ flags }: { flags: Record<string, boolean> }) {
  const t = useTranslations('account');
  const pathname = usePathname(); // locale-stripped
  const { count: unread } = useInboxUnread();
  const unreadText = unreadBadgeText(unread);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [pathname]);

  const link = (href: AccountHref) => {
    const item = ITEMS[href];
    const active =
      (item.exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`)) &&
      !item.excludes?.some((x) => pathname === x || pathname.startsWith(`${x}/`));
    return (
      <li key={href} className="shrink-0">
        <Link
          href={href}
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
          {href === '/inbox' && unreadText ? (
            <span className="ms-auto grid min-w-5 place-items-center rounded-full bg-danger-solid px-1.5 text-[11px] font-bold leading-5 text-white" aria-label={t('inboxUnread', { count: unread })}>
              {unreadText}
            </span>
          ) : null}
        </Link>
      </li>
    );
  };

  return (
    <nav aria-label={t('accountLabel')}>
      {/* On a phone the groups dissolve (`contents`) into one scrolling row; the headings show in the desktop sidebar only. */}
      <ul
        ref={listRef}
        className="-mx-1 flex gap-1 overflow-x-auto px-1 [mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)] [scrollbar-width:none] lg:mx-0 lg:flex-col lg:gap-3 lg:overflow-visible lg:px-0 lg:[mask-image:none] [&::-webkit-scrollbar]:hidden"
      >
        {visibleAccountGroups(flags).map((group) => (
          <li key={group.labelKey} className="contents lg:block">
            <p id={`nav-${group.labelKey}`} className="hidden px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground lg:block">
              {t(group.labelKey)}
            </p>
            <ul aria-labelledby={`nav-${group.labelKey}`} className="contents lg:flex lg:flex-col lg:gap-1">
              {group.hrefs.map(link)}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}
