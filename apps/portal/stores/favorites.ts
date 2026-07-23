'use client';

import { create } from 'zustand';
import { toggleFavorite } from '@Gezalink/api/public/favorites';
import { readGuest, writeGuest, clearGuest, GUEST_KEYS } from '@/lib/guest-storage';

/**
 * Favorites store. Guest mode is the default: toggles persist to localStorage.
 * On sign-in (P2) the sync orchestrator flips it into server mode via
 * `setServerFavorites` — from then on the store is an optimistic overlay of the
 * DB truth and does NOT write guest storage. First render is always neutral
 * (`hydrated: false`) so the SSR heart never mismatches the client (§3.3).
 */
interface FavoritesStore {
  ids: string[];
  hydrated: boolean;
  serverMode: boolean;
  hydrate: () => void;
  isFavorite: (id: string) => boolean;
  toggle: (id: string) => void;
  /** Called by the sync orchestrator after login — server becomes source of truth. */
  setServerFavorites: (ids: string[]) => void;
  /** Snapshot for the sync bulk-upsert. */
  getGuestIds: () => string[];
  /** Post-sync local wipe (§6.3 write-then-clear). */
  clearLocal: () => void;
}

export const useFavoritesStore = create<FavoritesStore>((set, get) => ({
  ids: [],
  hydrated: false,
  serverMode: false,

  hydrate: () => {
    if (get().hydrated) return;
    const ids = readGuest<string[]>(GUEST_KEYS.favorites, []);
    set({ ids: Array.isArray(ids) ? ids : [], hydrated: true });
  },

  isFavorite: (id) => get().ids.includes(id),

  toggle: (id) => {
    const cur = get().ids;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
    set({ ids: next });
    if (get().serverMode) {
      // Optimistic: persist to the DB. On failure, revert to the pre-toggle set.
      void toggleFavorite(id).catch(() => set({ ids: cur }));
    } else {
      writeGuest(GUEST_KEYS.favorites, next);
    }
  },

  setServerFavorites: (ids) => set({ ids, serverMode: true, hydrated: true }),

  getGuestIds: () => get().ids,

  clearLocal: () => {
    clearGuest(GUEST_KEYS.favorites);
    set({ ids: [] });
  },
}));
