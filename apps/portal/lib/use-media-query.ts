'use client';

import { useSyncExternalStore } from 'react';

/**
 * Subscribes to a CSS media query. The server snapshot is `false`, so the first client render
 * matches the server HTML; call sites use it only for things that appear after interaction (an
 * overlay's side), never for what is painted on load.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', notify);
      return () => mql.removeEventListener('change', notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
