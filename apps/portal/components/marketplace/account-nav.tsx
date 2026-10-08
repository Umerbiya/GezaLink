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

export function AccountNav() {
  const t = useTranslations('account');
  const pathname = usePathname(); // locale-stripped

  return (
    <nav className="flex gap-1 overflow-x-auto lg:flex-col">
      {ITEMS.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
            )}
          >
            <item.icon className="size-4" />
            {t(item.labelKey)}
          </Link>
        );
      })}
    </nav>
  );
}
