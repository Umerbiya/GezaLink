'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { Heart } from 'lucide-react';
import { useFavoritesStore } from '@/stores/favorites';
import { cn } from '@/lib/utils';

/**
 * The client island on an otherwise server-rendered card. Neutral (outline)
 * until the guest store hydrates so the SSR render matches (§3.3); pops on save.
 */
export function FavoriteButton({
  listingId,
  className,
  size = 18,
}: {
  listingId: string;
  className?: string;
  size?: number;
}) {
  const t = useTranslations('common');
  const hydrated = useFavoritesStore((s) => s.hydrated);
  const isFavorite = useFavoritesStore((s) => s.ids.includes(listingId));
  const toggle = useFavoritesStore((s) => s.toggle);
  const [pop, setPop] = useState(false);
  const active = hydrated && isFavorite;

  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? t('removeFromSaved') : t('saveHome')}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!active) {
          setPop(true);
          setTimeout(() => setPop(false), 420);
        }
        toggle(listingId);
      }}
      className={cn(
        'grid size-9 place-items-center rounded-full bg-background/85 text-foreground shadow-sm ring-1 ring-black/5 backdrop-blur transition hover:scale-105 hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Heart
        className={cn(
          'transition-colors',
          pop && 'heart-pop',
          active ? 'fill-[var(--danger)] text-[var(--danger)]' : 'text-foreground',
        )}
        style={{ width: size, height: size }}
      />
    </button>
  );
}
