'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Trash2, Check } from 'lucide-react';
import { clearAllGuest } from '@/lib/guest-storage';
import { useFavoritesStore } from '@/stores/favorites';
import { useRecentlyViewedStore } from '@/stores/recently-viewed';
import { useSavedSearchesStore } from '@/stores/saved-searches';
import { useContactInfoStore } from '@/stores/contact-info';
import { ctaVariants } from '@/components/marketplace/cta';

/**
 * Explicit "clear my saved info" control (§6.3). Wipes all guest datasets from
 * localStorage and resets the in-memory stores. Complements the automatic
 * 90-day TTL — a user can purge on demand without signing in. Irreversible, so
 * it asks once before clearing.
 */
export function ClearGuestData() {
  const t = useTranslations('common');
  const [stage, setStage] = useState<'idle' | 'confirm' | 'done'>('idle');

  const onClear = () => {
    clearAllGuest();
    useFavoritesStore.getState().clearLocal();
    useRecentlyViewedStore.getState().clearLocal();
    useSavedSearchesStore.getState().clearLocal();
    useContactInfoStore.getState().clearLocal();
    setStage('done');
  };

  if (stage === 'done') {
    return (
      <p role="status" className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
        <Check className="size-4 text-brand" aria-hidden /> {t('guestDataCleared')}
      </p>
    );
  }

  if (stage === 'confirm') {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 text-center">
        <p className="text-sm text-muted-foreground">{t('clearGuestDataConfirm')}</p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClear}
            className={ctaVariants({ size: 'sm', className: 'bg-danger-solid text-white hover:bg-danger-solid/90' })}
          >
            <Trash2 aria-hidden /> {t('confirmClear')}
          </button>
          <button type="button" onClick={() => setStage('idle')} className={ctaVariants({ variant: 'ghost', size: 'sm' })}>
            {t('cancel')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setStage('confirm')}
      className={ctaVariants({ variant: 'ghost', size: 'sm', className: 'mx-auto flex hover:bg-danger-bg hover:text-danger' })}
    >
      <Trash2 aria-hidden /> {t('clearGuestData')}
    </button>
  );
}
