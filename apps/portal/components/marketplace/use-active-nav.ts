'use client';

import { useSearchParams } from 'next/navigation';
import { usePathname } from '@/i18n/navigation';
import type { HeaderNavItem } from '@/components/marketplace/nav-links';

/**
 * The `href` of the nav item matching the current page, if any. Reads `useSearchParams`, so callers
 * must sit under a Suspense boundary (or inside something that mounts after hydration, like a sheet).
 */
export function useActiveNavHref(items: HeaderNavItem[]): string | undefined {
  const pathname = usePathname(); // locale-stripped
  const purpose = useSearchParams().get('purpose');
  return items.find((i) => i.pathname === pathname && (i.purpose === undefined || i.purpose === purpose))?.href;
}
