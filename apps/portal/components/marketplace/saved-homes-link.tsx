'use client';

import { Heart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { useFavoritesStore } from '@/stores/favorites';
import { cn } from '@/lib/utils';

/**
 * Header heart: a link to /favorites with the saved-homes count. The count is withheld until the
 * guest store has hydrated so the server HTML and the first client render agree (§3.3).
 */
export function SavedHomesLink({ className }: { className?: string }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const count = useFavoritesStore((s) => (s.hydrated ? s.ids.length : 0));

  return (
    <Link
      href="/favorites"
      aria-current={pathname === '/favorites' ? 'page' : undefined}
      aria-label={count > 0 ? t('savedHomesCount', { count }) : t('savedHomes')}
      className={cn(
        buttonVariants({ variant: 'ghost', size: 'icon' }),
        'relative size-10 rounded-full lg:size-9 text-muted-foreground hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-brand-text',
        className,
      )}
    >
      <Heart className="size-5" aria-hidden />
      {count > 0 ? (
        <span
          aria-hidden
          className="absolute right-0.5 top-0.5 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold leading-4 text-primary-foreground ring-2 ring-background"
        >
          {count > 9 ? '9+' : count}
        </span>
      ) : null}
    </Link>
  );
}
