'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Search, Heart, User, MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';

export function MobileBottomNav() {
  const pathname = usePathname();
  const t = useTranslations('nav');

  // Listing detail pages render their own mobile sticky CTA bar in this space.
  if (/\/listings\/[^/]+\/?$/.test(pathname)) return null;

  const navItems = [
    { label: t('home'), href: '/', icon: Home },
    { label: t('search'), href: '/listings', icon: Search },
    { label: 'Map', href: '/map', icon: MapPin },
    { label: t('saved'), href: '/saved', icon: Heart },
    { label: t('account'), href: '/account', icon: User },
  ];

  // Don't show on larger screens, only show on mobile/tablet.
  return (
    <nav role="navigation" aria-label="Main navigation" className="fixed bottom-0 left-0 right-0 z-50 flex h-16 items-center justify-around border-t border-slate-200 bg-white pb-safe md:hidden">
      {navItems.map((item) => {
        // Very simple active check
        const isActive =
          item.href === '/'
            ? pathname === '/' || pathname === '/am' || pathname === '/en'
            : pathname.includes(item.href);

        const Icon = item.icon;

        return (
          <Link
            key={item.href}
            href={item.href}
            aria-label={item.label}
            className={`flex flex-col items-center justify-center gap-1 w-full h-full transition-colors ${
              isActive ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Icon size={20} className={isActive ? 'fill-indigo-100' : ''} />
            <span className="text-[10px] font-semibold">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
