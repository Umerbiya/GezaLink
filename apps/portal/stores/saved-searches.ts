'use client';

import { create } from 'zustand';
import { readGuest, writeGuest, clearGuest, GUEST_KEYS } from '@/lib/guest-storage';
import { buildSavedSearchName } from '@/lib/saved-search-name';
import type { SearchFilters, SavedSearchDraft } from '@/lib/marketplace-types';

/**
 * Guest saved searches. Auto-names via `buildSavedSearchName` when the user
 * doesn't supply one (§3.5). Synced to `SavedSearch` on login (P2).
 */
interface SavedSearchesStore {
  items: SavedSearchDraft[];
  hydrated: boolean;
  hydrate: () => void;
  add: (filters: SearchFilters, opts?: { name?: string; subCityName?: string | null }) => SavedSearchDraft;
  remove: (id: string) => void;
  getGuestDrafts: () => SavedSearchDraft[];
  clearLocal: () => void;
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `ss_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export const useSavedSearchesStore = create<SavedSearchesStore>((set, get) => ({
  items: [],
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) return;
    const items = readGuest<SavedSearchDraft[]>(GUEST_KEYS.savedSearches, []);
    set({ items: Array.isArray(items) ? items : [], hydrated: true });
  },

  add: (filters, opts) => {
    const draft: SavedSearchDraft = {
      id: newId(),
      name: opts?.name?.trim() || buildSavedSearchName(filters, opts?.subCityName),
      filters,
      createdAt: new Date().toISOString(),
    };
    const next = [draft, ...get().items];
    set({ items: next });
    writeGuest(GUEST_KEYS.savedSearches, next);
    return draft;
  },

  remove: (id) => {
    const next = get().items.filter((s) => s.id !== id);
    set({ items: next });
    writeGuest(GUEST_KEYS.savedSearches, next);
  },

  getGuestDrafts: () => get().items,

  clearLocal: () => {
    clearGuest(GUEST_KEYS.savedSearches);
    set({ items: [] });
  },
}));
