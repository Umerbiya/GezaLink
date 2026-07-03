import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

import { useAuth } from '@/providers/auth-provider';
import {
  clearLocalSavedSearches,
  loadLocalSavedSearches,
  saveLocalSavedSearches,
} from '@/services/saved-searches-store';
import {
  deleteServerSavedSearch,
  fetchServerSavedSearches,
  insertServerSavedSearch,
  updateServerSavedSearchNotify,
} from '@/services/supabase/saved-searches-repo';
import type { SavedSearch, SearchFilters } from '@/types/search';

interface SavedSearchesContextValue {
  searches: SavedSearch[];
  hydrated: boolean;
  addSearch: (name: string, filters: SearchFilters, notify: boolean) => Promise<void>;
  removeSearch: (id: string) => void;
  toggleNotify: (id: string) => void;
  clearSearches: () => void;
}

const SavedSearchesContext = createContext<SavedSearchesContextValue | null>(null);

/**
 * Saved searches store (project.md §4.6). Persists to Supabase `saved_searches`
 * when signed in, to AsyncStorage when a guest, and bulk-syncs local → server on
 * sign-in (the lazy-auth sync event, project.md §2.6.8).
 */
export function SavedSearchesProvider({ children }: { children: ReactNode }) {
  const { user, isAuthenticated } = useAuth();
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;

    const run = async () => {
      if (user) {
        try {
          const local = await loadLocalSavedSearches();
          if (local.length) {
            await Promise.all(
              local.map((s) =>
                insertServerSavedSearch(user.id, s.name, s.filters, s.notify).catch(() => {}),
              ),
            );
            await clearLocalSavedSearches();
          }
          const server = await fetchServerSavedSearches();
          if (active) {
            setSearches(server);
            setHydrated(true);
          }
          return;
        } catch {
          // Fall through to local on any network/RLS error.
        }
      }
      const local = await loadLocalSavedSearches();
      if (active) {
        setSearches(local);
        setHydrated(true);
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [user]);

  // Persist locally only while a guest; signed-in state lives on the server.
  useEffect(() => {
    if (hydrated && !isAuthenticated) void saveLocalSavedSearches(searches);
  }, [searches, hydrated, isAuthenticated]);

  const addSearch = useCallback(
    async (name: string, filters: SearchFilters, notify: boolean) => {
      if (user) {
        const created = await insertServerSavedSearch(user.id, name, filters, notify);
        setSearches((prev) => [created, ...prev]);
        return;
      }
      const created: SavedSearch = {
        id: `ss_${Date.now()}`,
        name,
        filters,
        notify,
        lastNotifiedAt: null,
        createdAt: Date.now(),
      };
      setSearches((prev) => [created, ...prev]);
    },
    [user],
  );

  const removeSearch = useCallback(
    (id: string) => {
      setSearches((prev) => prev.filter((s) => s.id !== id));
      if (user) void deleteServerSavedSearch(id).catch(() => {});
    },
    [user],
  );

  const toggleNotify = useCallback(
    (id: string) => {
      const current = searches.find((s) => s.id === id);
      if (!current) return;
      const notify = !current.notify;
      setSearches((prev) => prev.map((s) => (s.id === id ? { ...s, notify } : s)));
      if (user) void updateServerSavedSearchNotify(id, current.filters, notify).catch(() => {});
    },
    [searches, user],
  );

  const clearSearches = useCallback(() => setSearches([]), []);

  return (
    <SavedSearchesContext.Provider
      value={{ searches, hydrated, addSearch, removeSearch, toggleNotify, clearSearches }}
    >
      {children}
    </SavedSearchesContext.Provider>
  );
}

export function useSavedSearches(): SavedSearchesContextValue {
  const ctx = useContext(SavedSearchesContext);
  if (!ctx) throw new Error('useSavedSearches must be used within a SavedSearchesProvider');
  return ctx;
}
