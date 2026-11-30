'use client';

import { useTranslations } from 'next-intl';
import { LayoutGrid, Map as MapIcon } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { cn } from '@/lib/utils';

/**
 * Grid · Map switch between `/listings` and `/map` that carries the active filters across, so
 * moving to the map does not throw the search away. Two links, not a pressed-state toggle: each
 * one is a navigation, and `aria-current` marks the page you are on.
 */
export function ViewToggle({ current, className }: { current: 'grid' | 'map'; className?: string }) {
  const t = useTranslations('listings');
  const query = filtersToQuery(parseSearchFilters(useSearchParams()));

  const item = (view: 'grid' | 'map', pathname: '/listings' | '/map', label: string, Icon: typeof MapIcon) => (
    <Link
      href={{ pathname, query }}
      aria-current={current === view ? 'page' : undefined}
      className={cn(
        buttonVariants({ variant: current === view ? 'default' : 'ghost', size: 'md', shape: 'pill' }),
        'h-full px-3.5',
      )}
    >
      <Icon aria-hidden /> {label}
    </Link>
  );

  return (
    <nav
      aria-label={t('viewAria')}
      className={cn('inline-flex h-10 shrink-0 items-center rounded-full border border-border bg-background p-0.5', className)}
    >
      {item('grid', '/listings', t('viewGrid'), LayoutGrid)}
      {item('map', '/map', t('viewMap'), MapIcon)}
    </nav>
  );
}
