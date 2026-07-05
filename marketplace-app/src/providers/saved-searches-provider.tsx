import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

import { useAuth } from '@/providers/auth-provider';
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
}

const SavedSearchesContext = createContext<SavedSearchesContextValue | null>(null);

/**
 * Saved searches store (project.md §4.6). Persisted to Supabase `saved_searches`
 * for the signed-in user; the server is the source of truth. The app requires
 * authentication, so there is no on-device guest copy to reconcile.
 */
export function SavedSearchesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!user) {
        if (active) {
          setSearches([]);
          setHydrated(true);
        }
        return;
      }
      try {
        const server = await fetchServerSavedSearches();
        if (active) {
          setSearches(server);
          setHydrated(true);
        }
      } catch {
        if (active) setHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

  const addSearch = useCallback(
    async (name: string, filters: SearchFilters, notify: boolean) => {
      if (!user) return;
      const created = await insertServerSavedSearch(user.id, name, filters, notify);
      setSearches((prev) => [created, ...prev]);
    },
    [user],
  );

  const removeSearch = useCallback((id: string) => {
    setSearches((prev) => prev.filter((s) => s.id !== id));
    void deleteServerSavedSearch(id).catch(() => {});
  }, []);

  const toggleNotify = useCallback(
    (id: string) => {
      const current = searches.find((s) => s.id === id);
      if (!current) return;
      const notify = !current.notify;
      setSearches((prev) => prev.map((s) => (s.id === id ? { ...s, notify } : s)));
      void updateServerSavedSearchNotify(id, current.filters, notify).catch(() => {});
    },
    [searches],
  );

  return (
    <SavedSearchesContext.Provider
      value={{ searches, hydrated, addSearch, removeSearch, toggleNotify }}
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
