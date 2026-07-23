'use client';

import { useEffect } from 'react';
import { useRecentlyViewedStore } from '@/stores/recently-viewed';

/**
 * Records a listing view into the guest recently-viewed store. Renders nothing;
 * dropped onto the detail page. Waits for hydration so it doesn't clobber the
 * persisted list on first mount.
 */
export function RecordView({ listingId }: { listingId: string }) {
  useEffect(() => {
    const store = useRecentlyViewedStore.getState();
    if (!store.hydrated) store.hydrate();
    useRecentlyViewedStore.getState().record(listingId);
  }, [listingId]);

  return null;
}
