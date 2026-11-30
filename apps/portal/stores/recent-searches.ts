'use client';

import { create } from 'zustand';
import { readGuest, writeGuest, GUEST_KEYS } from '@/lib/guest-storage';

const MAX = 6;

/** The guest's last few free-text searches, most recent first, deduped case-insensitively. Client-only. */
interface RecentSearchesStore {
  terms: string[];
  hydrated: boolean;
  hydrate: () => void;
  record: (term: string) => void;
  clearLocal: () => void;
}

export const useRecentSearchesStore = create<RecentSearchesStore>((set, get) => ({
  terms: [],
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) return;
    const terms = readGuest<string[]>(GUEST_KEYS.recentSearches, []);
    set({
      terms: Array.isArray(terms) ? terms.filter((t) => typeof t === 'string').slice(0, MAX) : [],
      hydrated: true,
    });
  },

  record: (term) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    const next = [clean, ...get().terms.filter((t) => t.toLowerCase() !== clean.toLowerCase())].slice(0, MAX);
    set({ terms: next });
    writeGuest(GUEST_KEYS.recentSearches, next);
  },

  clearLocal: () => {
    writeGuest(GUEST_KEYS.recentSearches, []);
    set({ terms: [] });
  },
}));
