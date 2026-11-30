'use client';

import { useEffect } from 'react';
import { useFavoritesStore } from '@/stores/favorites';
import { useRecentlyViewedStore } from '@/stores/recently-viewed';
import { useSavedSearchesStore } from '@/stores/saved-searches';
import { useContactInfoStore } from '@/stores/contact-info';
import { useRecentSearchesStore } from '@/stores/recent-searches';

/**
 * Rehydrates every guest store from localStorage after mount. Runs client-side
 * only, so server render stays neutral and there is no hydration mismatch
 * (§3.3). Mounted once in the root Providers.
 */
export function GuestStoreHydrator() {
  useEffect(() => {
    useFavoritesStore.getState().hydrate();
    useRecentlyViewedStore.getState().hydrate();
    useSavedSearchesStore.getState().hydrate();
    useContactInfoStore.getState().hydrate();
    useRecentSearchesStore.getState().hydrate();
  }, []);

  return null;
}
