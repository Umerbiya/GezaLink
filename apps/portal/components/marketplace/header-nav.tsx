import { Suspense } from 'react';
import { ActiveNavLinks } from '@/components/marketplace/active-nav-links';
import { NavLinks, type HeaderNavItem } from '@/components/marketplace/nav-links';

export type { HeaderNavItem };

/**
 * Primary navigation. The links are in the server-rendered HTML on every route, static and ISR
 * included (audit C-16). Which one is active needs `useSearchParams`, which opts a component out of
 * static rendering, so only `ActiveNavLinks` reads it, inside a Suspense boundary whose fallback is
 * the same links without the highlight. The boundary replaces nothing but the highlight.
 */
export function HeaderNav({ items, label }: { items: HeaderNavItem[]; label: string }) {
  return (
    <nav className="hidden items-center gap-1 text-sm font-medium md:flex" aria-label={label}>
      <Suspense fallback={<NavLinks items={items} />}>
        <ActiveNavLinks items={items} />
      </Suspense>
    </nav>
  );
}
