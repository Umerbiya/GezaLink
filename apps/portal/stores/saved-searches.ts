'use client';

import { create } from 'zustand';
import { createSavedSearch, deleteSavedSearch, setSavedSearchAlert } from '@Gezalink/api/public/saved-searches';
import { alertFrequencyOf, withAlertFrequency, type AlertFrequency } from '@Gezalink/core-sdk/saved-searches';
import { readGuest, writeGuest, clearGuest, GUEST_KEYS } from '@/lib/guest-storage';
import { buildSavedSearchName } from '@/lib/saved-search-name';
import type { SearchFilters, SavedSearchDraft } from '@/lib/marketplace-types';

/**
 * Saved searches. Guest mode is the default: saves persist to localStorage and
 * are merged into `SavedSearch` on login (§3.5). On sign-in the sync orchestrator
 * flips the store into server mode via `setServerSearches` — from then on it is
 * an optimistic overlay of the DB truth (so the cron can fire new-match alerts,
 * W59/F2) and does NOT write guest storage. Auto-names via `buildSavedSearchName`
 * when the user doesn't supply one.
 */
interface SavedSearchesStore {
  items: SavedSearchDraft[];
  hydrated: boolean;
  serverMode: boolean;
  hydrate: () => void;
  add: (filters: SearchFilters, opts?: { name?: string; subCityName?: string | null; alert?: AlertFrequency }) => SavedSearchDraft;
  remove: (id: string) => void;
  /** How often a saved search may alert (S6.3). Optimistic; a failed server write puts the old choice back. */
  setAlert: (id: string, frequency: AlertFrequency) => void;
  /** Called by the sync orchestrator after login — server becomes source of truth. */
  setServerSearches: (rows: ServerSavedSearch[]) => void;
  getGuestDrafts: () => SavedSearchDraft[];
  clearLocal: () => void;
}

/** The subset of the DB `SavedSearch` row the store renders. */
export interface ServerSavedSearch {
  id: string;
  name: string;
  filters: unknown;
  created_at: Date | string;
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `ss_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export const useSavedSearchesStore = create<SavedSearchesStore>((set, get) => ({
  items: [],
  hydrated: false,
  serverMode: false,

  hydrate: () => {
    if (get().hydrated) return;
    const items = readGuest<SavedSearchDraft[]>(GUEST_KEYS.savedSearches, []);
    set({ items: Array.isArray(items) ? items : [], hydrated: true });
  },

  add: (filters, opts) => {
    const draft: SavedSearchDraft = {
      id: newId(),
      name: opts?.name?.trim() || buildSavedSearchName(filters, opts?.subCityName),
      // The choice is folded into the stored filters (`alert_frequency`, with `notify` kept equal), like the app's switch.
      filters: withAlertFrequency(filters, opts?.alert ?? 'instant'),
      createdAt: new Date().toISOString(),
    };
    const prev = get().items;
    const next = [draft, ...prev];
    set({ items: next });

    if (get().serverMode) {
      // Optimistic: persist to the DB, then swap the temp id for the real row id
      // so a later delete targets the right row. Revert on failure.
      void createSavedSearch({ name: draft.name, filters: draft.filters })
        .then((res) => {
          if (res?.data?.id) {
            set({ items: get().items.map((s) => (s.id === draft.id ? { ...s, id: res.data!.id } : s)) });
          } else {
            set({ items: get().items.filter((s) => s.id !== draft.id) });
          }
        })
        .catch(() => set({ items: get().items.filter((s) => s.id !== draft.id) }));
    } else {
      writeGuest(GUEST_KEYS.savedSearches, next);
    }
    return draft;
  },

  remove: (id) => {
    const prev = get().items;
    const next = prev.filter((s) => s.id !== id);
    set({ items: next });
    if (get().serverMode) {
      void deleteSavedSearch(id).catch(() => set({ items: prev }));
    } else {
      writeGuest(GUEST_KEYS.savedSearches, next);
    }
  },

  setAlert: (id, frequency) => {
    const prev = get().items;
    const current = prev.find((s) => s.id === id);
    if (!current || alertFrequencyOf(current.filters) === frequency) return;
    const next = prev.map((s) => (s.id === id ? { ...s, filters: withAlertFrequency(s.filters, frequency) } : s));
    set({ items: next });
    if (get().serverMode) {
      void setSavedSearchAlert(id, frequency)
        .then((res) => {
          if (!res?.data) set({ items: get().items.map((s) => (s.id === id ? { ...s, filters: current.filters } : s)) });
        })
        .catch(() => set({ items: get().items.map((s) => (s.id === id ? { ...s, filters: current.filters } : s)) }));
    } else {
      writeGuest(GUEST_KEYS.savedSearches, next);
    }
  },

  setServerSearches: (rows) =>
    set({
      serverMode: true,
      hydrated: true,
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        filters: (r.filters ?? {}) as SearchFilters,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    }),

  getGuestDrafts: () => get().items,

  clearLocal: () => {
    clearGuest(GUEST_KEYS.savedSearches);
    set({ items: [] });
  },
}));
