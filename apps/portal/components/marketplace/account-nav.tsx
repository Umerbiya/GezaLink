'use client';

import { LayoutGrid, MessageSquare, Heart, Search, User, type LucideIcon } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

const ITEMS: { href: string; label: string; icon: LucideIcon; exact?: boolean }[] = [
  { href: '/account', label: 'Overview', icon: LayoutGrid, exact: true },
  { href: '/account/leads', label: 'My enquiries', icon: MessageSquare },
  { href: '/favorites', label: 'Saved Homes', icon: Heart },
  { href: '/saved-searches', label: 'Saved Searches', icon: Search },
  { href: '/account/profile', label: 'Profile', icon: User },
];

export function AccountNav() {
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
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
