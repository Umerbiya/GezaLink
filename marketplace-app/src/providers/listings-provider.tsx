import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

import { sampleProperties } from '@/data/sample-properties';
import { featuredFrom, filterListings, findListing, type ListingQuery } from '@/services/listings';
import { loadCachedListings, saveCachedListings } from '@/services/listings-cache';
import { fetchSupabaseListings } from '@/services/supabase/listings-repo';
import type { Property } from '@/types/property';

interface ListingsContextValue {
  listings: Property[];
  hydrated: boolean;
  /** Where the current data came from. */
  source: 'supabase' | 'cache' | 'sample';
  /** True when the last fetch failed (offline / server error). */
  error: boolean;
  getById: (id: string) => Property | undefined;
  featured: () => Property[];
  query: (q?: ListingQuery) => Property[];
  refresh: () => void;
  /** Awaitable reload (for pull-to-refresh). */
  reload: () => Promise<void>;
}

const ListingsContext = createContext<ListingsContextValue | null>(null);

interface LoadResult {
  listings: Property[];
  source: 'supabase' | 'cache' | 'sample';
  error: boolean;
}

/** Pure fetch with cache + sample fallback — no state, so it's safe from effects/reload. */
async function fetchListingsWithFallback(): Promise<LoadResult> {
  try {
    const remote = await fetchSupabaseListings();
    if (remote.length > 0) {
      void saveCachedListings(remote);
      return { listings: remote, source: 'supabase', error: false };
    }
    const cached = await loadCachedListings();
    if (cached) return { listings: cached, source: 'cache', error: false };
    return { listings: sampleProperties, source: 'sample', error: false };
  } catch {
    const cached = await loadCachedListings();
    if (cached) return { listings: cached, source: 'cache', error: true };
    return { listings: sampleProperties, source: 'sample', error: true };
  }
}

/**
 * Loads listings from Supabase (`mobile_listings` views) with a graceful fallback
 * to bundled sample data when offline or the backend has no rows. Holds the set
 * in memory so screens read it synchronously.
 */
export function ListingsProvider({ children }: { children: ReactNode }) {
  const [listings, setListings] = useState<Property[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [source, setSource] = useState<'supabase' | 'cache' | 'sample'>('supabase');
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const r = await fetchListingsWithFallback();
      if (active) {
        setListings(r.listings);
        setSource(r.source);
        setError(r.error);
        setHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const getById = useCallback((id: string) => findListing(listings, id), [listings]);
  const featured = useCallback(() => featuredFrom(listings), [listings]);
  const query = useCallback((q?: ListingQuery) => filterListings(listings, q ?? {}), [listings]);
  const reload = useCallback(async () => {
    const r = await fetchListingsWithFallback();
    setListings(r.listings);
    setSource(r.source);
    setError(r.error);
    setHydrated(true);
  }, []);
  const refresh = useCallback(() => {
    void reload();
  }, [reload]);

  return (
    <ListingsContext.Provider
      value={{ listings, hydrated, source, error, getById, featured, query, refresh, reload }}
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
