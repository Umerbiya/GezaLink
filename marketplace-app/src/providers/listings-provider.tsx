import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

import { sampleProperties } from '@/data/sample-properties';
import { useErrorRetry } from '@/hooks/use-error-retry';
import { classifyError, type AppErrorKind } from '@/lib/errors';
import { captureError } from '@/lib/telemetry';
import { useMaintenance } from '@/providers/maintenance-provider';
import { useNetwork, useOnReconnect } from '@/providers/network-provider';
import { featuredFrom, filterListings, findListing, type ListingQuery } from '@/services/listings';
import { loadCachedListings, saveCachedListings } from '@/services/listings-cache';
import { fetchSupabaseListings } from '@/services/supabase/listings-repo';
import type { Property } from '@/types/property';

interface ListingsContextValue {
  listings: Property[];
  hydrated: boolean;
  /** Where the current data came from. */
  source: 'supabase' | 'cache' | 'sample';
  /** Classified reason the last fetch failed, or `null` if it succeeded. Note
   * this can be non-null even while `listings` has data — the cache/sample
   * fallback below still ran, so screens should generally only surface this
   * via their empty state (no data *and* a failure), not block a populated list. */
  errorKind: AppErrorKind | null;
  getById: (id: string) => Property | undefined;
  featured: () => Property[];
  query: (q?: ListingQuery) => Property[];
  refresh: () => void;
  /** Awaitable reload (for pull-to-refresh). */
  reload: () => Promise<void>;
  /** Guarded retry for use with `ErrorView` — deduped/debounced, see `useErrorRetry`. */
  retry: () => void;
  retrying: boolean;
}

const ListingsContext = createContext<ListingsContextValue | null>(null);

interface LoadResult {
  listings: Property[];
  source: 'supabase' | 'cache' | 'sample';
  /** The raw caught error, or `null` on success — classified by the caller,
   * which has access to the live `isOnline` state this pure function doesn't. */
  error: unknown;
}

/** Pure fetch with cache + sample fallback — no state, so it's safe from effects/reload. */
async function fetchListingsWithFallback(): Promise<LoadResult> {
  try {
    const remote = await fetchSupabaseListings();
    if (remote.length > 0) {
      void saveCachedListings(remote);
      return { listings: remote, source: 'supabase', error: null };
    }
    const cached = await loadCachedListings();
    if (cached) return { listings: cached, source: 'cache', error: null };
    return { listings: sampleProperties, source: 'sample', error: null };
  } catch (err) {
    const cached = await loadCachedListings();
    if (cached) return { listings: cached, source: 'cache', error: err };
    return { listings: sampleProperties, source: 'sample', error: err };
  }
}

/**
 * Loads listings from Supabase (`mobile_listings` views) with a graceful fallback
 * to bundled sample data when offline or the backend has no rows. Holds the set
 * in memory so screens read it synchronously.
 */
export function ListingsProvider({ children }: { children: ReactNode }) {
  const { isOnline } = useNetwork();
  const { reportMaintenance, clearMaintenance } = useMaintenance();
  const [listings, setListings] = useState<Property[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [source, setSource] = useState<'supabase' | 'cache' | 'sample'>('supabase');
  const [errorKind, setErrorKind] = useState<AppErrorKind | null>(null);

  const applyResult = useCallback(
    (r: LoadResult) => {
      setListings(r.listings);
      setSource(r.source);
      if (r.error == null) {
        setErrorKind(null);
        clearMaintenance();
        return;
      }
      const kind = classifyError(r.error, isOnline);
      setErrorKind(kind);
      captureError(r.error, { provider: 'listings', kind });
      if (kind === 'maintenance') reportMaintenance();
    },
    [isOnline, clearMaintenance, reportMaintenance],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      const r = await fetchListingsWithFallback();
      if (active) {
        applyResult(r);
        setHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
    // Deliberately run once on mount — `applyResult`'s identity can change with
    // `isOnline`, but this initial load shouldn't re-fire on every flap;
    // reconnect-triggered reloads are handled separately below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getById = useCallback((id: string) => findListing(listings, id), [listings]);
  const featured = useCallback(() => featuredFrom(listings), [listings]);
  const query = useCallback((q?: ListingQuery) => filterListings(listings, q ?? {}), [listings]);
  const reload = useCallback(async () => {
    const r = await fetchListingsWithFallback();
    applyResult(r);
    setHydrated(true);
  }, [applyResult]);
  const refresh = useCallback(() => {
    void reload();
  }, [reload]);
  const { retry, retrying } = useErrorRetry(reload);

  // Connectivity was lost mid-fetch (or on launch) and the fallback path
  // couldn't reach Supabase — retry automatically once the network comes back
  // instead of leaving the "couldn't load" screen up until the user manually
  // pulls to refresh. `useOnReconnect` always calls the latest closure, so this
  // safely reads the current `errorKind` without needing to re-subscribe on change.
  useOnReconnect(() => {
    if (errorKind) retry();
  });

  return (
    <ListingsContext.Provider
      value={{ listings, hydrated, source, errorKind, getById, featured, query, refresh, reload, retry, retrying }}
    >
      {children}
    </ListingsContext.Provider>
  );
}

export function useListings(): ListingsContextValue {
  const ctx = useContext(ListingsContext);
  if (!ctx) throw new Error('useListings must be used within a ListingsProvider');
  return ctx;
}
