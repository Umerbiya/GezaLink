'use client';

import { create } from 'zustand';
import { readGuest, writeGuest, clearGuest, GUEST_KEYS } from '@/lib/guest-storage';

const MAX = 50;

/**
 * Recently-viewed listing IDs — a capped, most-recent-first ring buffer,
 * deduped by ID. Synced to `RecentlyViewed` on login (P2). Client-only.
 */
interface RecentlyViewedStore {
  ids: string[];
  hydrated: boolean;
  hydrate: () => void;
  record: (id: string) => void;
  getGuestIds: () => string[];
  clearLocal: () => void;
}

export const useRecentlyViewedStore = create<RecentlyViewedStore>((set, get) => ({
  ids: [],
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) return;
    const ids = readGuest<string[]>(GUEST_KEYS.recentlyViewed, []);
    set({ ids: Array.isArray(ids) ? ids.slice(0, MAX) : [], hydrated: true });
  },

  record: (id) => {
    const next = [id, ...get().ids.filter((x) => x !== id)].slice(0, MAX);
    set({ ids: next });
    writeGuest(GUEST_KEYS.recentlyViewed, next);
  },

  getGuestIds: () => get().ids,

  clearLocal: () => {
    clearGuest(GUEST_KEYS.recentlyViewed);
    set({ ids: [] });
  },
}));
