'use client';

import { useSyncExternalStore } from 'react';

export type MobilePlatform = 'ios' | 'android' | null;

const subscribe = () => () => {};

function detect(): MobilePlatform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return null;
}

/**
 * The phone platform the page is open on, or `null` on a desktop browser. The server snapshot is
 * `null`, so the server HTML is always the desktop variant and a phone swaps after hydration with
 * no mismatch. Used to offer a `gezalink://` deep link only where it can open something
 * (audit C-35): on a desktop it does nothing.
 */
export function useMobilePlatform(): MobilePlatform {
  return useSyncExternalStore(subscribe, detect, () => null);
}
