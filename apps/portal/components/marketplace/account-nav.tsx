'use client';

import { LayoutGrid, MessageSquare, Tag, Calendar, Heart, Search, Bell, User, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

const ITEMS: { href: string; labelKey: string; icon: LucideIcon; exact?: boolean }[] = [
  { href: '/account', labelKey: 'navOverview', icon: LayoutGrid, exact: true },
  { href: '/offers', labelKey: 'navOffers', icon: Tag },
  { href: '/appointments', labelKey: 'navViewings', icon: Calendar },
  { href: '/account/requests', labelKey: 'navRequests', icon: MessageSquare },
  { href: '/notifications', labelKey: 'navNotifications', icon: Bell },
  { href: '/favorites', labelKey: 'navSavedHomes', icon: Heart },
  { href: '/saved-searches', labelKey: 'navSavedSearches', icon: Search },
  { href: '/account/profile', labelKey: 'navProfile', icon: User },
];

/**
 * Account navigation: a horizontal, scrollable tab row on small screens and a
 * vertical list in the desktop sidebar. Marks the current section with
 * `aria-current="page"`.
 */
export function AccountNav() {
  const t = useTranslations('account');
  const pathname = usePathname(); // locale-stripped

  return (
    <nav aria-label={t('accountLabel')}>
      <ul className="-mx-1 flex gap-1 overflow-x-auto px-1 [scrollbar-width:none] lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
        {ITEMS.map((item) => {
          const active = item.exact
            ? pathname === item.href
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-brand-light text-brand'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <item.icon className="size-4" aria-hidden />
                {t(item.labelKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
