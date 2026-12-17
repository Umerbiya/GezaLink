'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * `false` on the server and during the hydration render, `true` from the next render on. Use it to keep a client-only fact (a react-query
 * cache entry another component filled first, `localStorage`, ...) out of the FIRST render of a component the server also renders: React
 * hydrates with the server snapshot, so the markup matches, then re-renders with the client's.
 *
 * Why it exists (dec-13 R5.3 F5): `useMessagingEnabled` read a shared query cache. The listing page's contact card hydrates later than
 * the header, and when the header's flag request had already resolved, the card's first client render saw `true` and drew a button the
 * server HTML (rendered with an empty cache) did not contain: React error #418, intermittent because it was a race.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
