'use client';

import { Heart } from 'lucide-react';
import { useFavoritesStore } from '@/stores/favorites';
import { cn } from '@/lib/utils';

/**
 * The client island on an otherwise server-rendered card. Before the guest
 * store hydrates, `active` is false → a neutral (outline) heart that matches the
 * server render, so there is no hydration mismatch (§3.3). After hydration it
 * reflects the persisted guest favorites (and, post-login, the server truth).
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
  const hydrated = useFavoritesStore((s) => s.hydrated);
  const isFavorite = useFavoritesStore((s) => s.ids.includes(listingId));
  const toggle = useFavoritesStore((s) => s.toggle);
  const active = hydrated && isFavorite;

  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? 'Remove from saved homes' : 'Save home'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle(listingId);
      }}
      className={cn(
        'grid size-9 place-items-center rounded-full bg-background/85 text-foreground shadow-sm backdrop-blur transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Heart
        className={cn('transition-colors', active ? 'fill-red-500 text-red-500' : 'text-foreground')}
        style={{ width: size, height: size }}
      />
    </button>
  );
}
