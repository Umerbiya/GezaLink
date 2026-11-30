'use client';

import { useActiveNavHref } from '@/components/marketplace/use-active-nav';
import { NavLinks, type HeaderNavItem } from '@/components/marketplace/nav-links';

/** Client island: the nav links with the current page highlighted. */
export function ActiveNavLinks({ items }: { items: HeaderNavItem[] }) {
  const activeHref = useActiveNavHref(items);
  return <NavLinks items={items} activeHref={activeHref} />;
}
