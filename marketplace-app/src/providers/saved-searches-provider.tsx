import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

import { useErrorRetry } from '@/hooks/use-error-retry';
import { classifyError, type AppErrorKind } from '@/lib/errors';
import { captureError } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useNetwork, useOnReconnect } from '@/providers/network-provider';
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
  /** Classified reason the last server fetch failed — nothing loaded for this
   * user yet while this is set. `null` once synced successfully. */
  errorKind: AppErrorKind | null;
  /** Guarded retry for use with `ErrorView` — deduped/debounced, see `useErrorRetry`. */
  retry: () => void;
  retrying: boolean;
  /** Returns the created row so a caller can cite it — e.g. a find-me brief
   *  recording which saved search it came from. Null when there is no signed-in
   *  user, which is the same no-op this has always been. */
  addSearch: (name: string, filters: SearchFilters, notify: boolean) => Promise<SavedSearch | null>;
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
  const { isOnline } = useNetwork();
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [errorKind, setErrorKind] = useState<AppErrorKind | null>(null);
  /** Mirrors `errorKind` outside React state for `useOnReconnect`'s closure. */
  const staleRef = useRef(false);

  const syncFromServer = useCallback(
    async (forUser: boolean) => {
      if (!forUser) return;
      try {
        const server = await fetchServerSavedSearches();
        setSearches(server);
        setHydrated(true);
        setErrorKind(null);
        staleRef.current = false;
      } catch (err) {
        const kind = classifyError(err, isOnline);
        setHydrated(true);
        setErrorKind(kind);
        staleRef.current = true;
        captureError(err, { provider: 'saved-searches', kind });
      }
    },
    [isOnline],
  );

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
      if (active) await syncFromServer(true);
    })();
    return () => {
      active = false;
    };
    // Deliberately keyed on `user` only — see the equivalent comment in
    // favorites-provider.tsx for why `syncFromServer` is excluded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const retryFn = useCallback(() => syncFromServer(!!user), [syncFromServer, user]);
  const { retry, retrying } = useErrorRetry(retryFn);

  // Retry automatically once connectivity is restored — same rationale as
  // listings/appointments: a failed launch-time fetch otherwise only ever
  // retries on a manual pull-to-refresh, which this screen doesn't even offer.
  useOnReconnect(() => {
    if (staleRef.current) retry();
  });

  const addSearch = useCallback(
    async (name: string, filters: SearchFilters, notify: boolean) => {
      if (!user) return null;
      const created = await insertServerSavedSearch(user.id, name, filters, notify);
      setSearches((prev) => [created, ...prev]);
      return created;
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
      value={{ searches, hydrated, errorKind, retry, retrying, addSearch, removeSearch, toggleNotify }}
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
