'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { Trash2, Check } from 'lucide-react';
import { clearAllGuest } from '@/lib/guest-storage';
import { useFavoritesStore } from '@/stores/favorites';
import { useRecentlyViewedStore } from '@/stores/recently-viewed';
import { useSavedSearchesStore } from '@/stores/saved-searches';
import { useContactInfoStore } from '@/stores/contact-info';

/**
 * Explicit "clear my saved info" control (§6.3). Wipes all guest datasets from
 * localStorage and resets the in-memory stores. Complements the automatic
 * 90-day TTL — a user can purge on demand without signing in.
 */
export function ClearGuestData() {
  const t = useTranslations('common');
  const [done, setDone] = useState(false);

  const onClear = () => {
    clearAllGuest();
    useFavoritesStore.getState().clearLocal();
    useRecentlyViewedStore.getState().clearLocal();
    useSavedSearchesStore.getState().clearLocal();
    useContactInfoStore.getState().clearLocal();
    setDone(true);
  };

  if (done) {
    return (
      <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
        <Check className="size-4 text-primary" /> Your saved info was cleared from this device.
      </p>
    );
  }

  return (
    <button
      type="button"
      onClick={onClear}
      className="mx-auto flex items-center gap-1.5 text-sm text-muted-foreground hover:text-destructive"
    >
      <Trash2 className="size-4" /> {t('clearGuestData')}
    </button>
  );
}
