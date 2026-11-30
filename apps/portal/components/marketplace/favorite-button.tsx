'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { Heart } from 'lucide-react';
import { toast } from 'sonner';
import { useFavoritesStore } from '@/stores/favorites';
import { Button } from '@/components/ui/button';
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
    <Button
      type="button"
      variant="ghost"
      size="icon-md"
      shape="pill"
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
        // One toast per card (id), so rapid taps replace it instead of stacking; Undo flips it back.
        toast(active ? t('removedFromFavorites') : t('savedToFavorites'), {
          id: `favorite-${listingId}`,
          action: { label: t('undo'), onClick: () => toggle(listingId) },
        });
      }}
      className={cn(
        'bg-background/85 text-foreground shadow-sm ring-1 ring-black/5 backdrop-blur hover:scale-105 hover:bg-background',
        className,
      )}
    >
      <Heart
        className={cn(
          'transition-colors',
          pop && 'heart-pop',
          active ? 'fill-danger text-danger' : 'text-foreground',
        )}
        style={{ width: size, height: size }}
      />
    </Button>
  );
}
