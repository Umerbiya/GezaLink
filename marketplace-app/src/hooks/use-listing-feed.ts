import { useCallback, useEffect, useRef, useState } from 'react';

import { useFeedPages } from '@/hooks/use-feed-pages';
import { useListings } from '@/providers/listings-provider';
import { type FeedSort, feedFilterParams, fetchListingsPage, fetchMatchCount, hasFeedFilters } from '@/services/api/listings-repo';
import type { ListingQuery } from '@/services/listings';
import type { Property } from '@/types/property';

const FILTER_DEBOUNCE_MS = 250;

export interface ListingFeed {
  items: Property[];
  hasMore: boolean;
  /** The first page for the current filters is still being fetched (the old items stay on screen until it lands). */
  loading: boolean;
  loadingMore: boolean;
  /** The last fetch for the current filters failed. */
  error: unknown;
  /** A further page failed: the list stops asking until `retryMore`. */
  moreFailed: boolean;
  /** For `onEndReached`: safe to call as often as the list likes. */
  loadMore: () => void;
  retryMore: () => void;
  reload: () => Promise<void>;
}

/**
 * The listings a screen shows for `query`: with no filter, the provider's own pages of the feed; with one, pages the
 * server filters and orders (`GET /v1/listings?v=3&<filters>`) instead of the phone filtering what it downloaded (PERF-001).
 * Both load 10 at a time by keyset cursor, on the same loader (`useFeedPages`). A new filter shows the old list until its first page
 * arrives, and a page still on its way for the old filter is dropped.
 */
export function useListingFeed(query: ListingQuery, sort: FeedSort = 'recommended'): ListingFeed {
  const provider = useListings();
  const filtered = hasFeedFilters(query, sort);
  const key = feedFilterParams(query, sort);

  // A filter changing on every keystroke is one request after it settles.
  const [settledKey, setSettledKey] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setSettledKey(key), FILTER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key]);

  const queryRef = useRef(query);
  useEffect(() => {
    queryRef.current = query;
  });
  const sortRef = useRef(sort);
  useEffect(() => {
    sortRef.current = sort;
  });

  const pages = useFeedPages<Property>();
  const { reset, loadMore: loadMorePages } = pages;
  // What the first page for `key` answered: the list itself is `pages`.
  const [first, setFirst] = useState<{ key: string; error: unknown } | null>(null);
  const firstKey = useRef<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!settledKey) return;
    let active = true;
    // Later pages are asked with the query this first page was asked with: a cursor belongs to its filters and sort.
    const q = queryRef.current;
    const s = sortRef.current;
    void (async () => {
      try {
        const page = await fetchListingsPage(null, q, s);
        if (!active) return;
        reset(page.items, page.nextCursor, (cursor) => fetchListingsPage(cursor, q, s), 'listing-feed');
        firstKey.current = settledKey;
        setFirst({ key: settledKey, error: null });
      } catch (error) {
        if (!active) return;
        // A failed reload keeps the list the person has; a failed new filter has nothing to show.
        if (firstKey.current !== settledKey) {
          reset([], null, () => Promise.reject(error), 'listing-feed');
          firstKey.current = settledKey;
        }
        setFirst({ key: settledKey, error });
      }
    })();
    return () => {
      active = false;
    };
  }, [settledKey, reloadTick, reset]);

  const ready = first != null && first.key === settledKey && settledKey === key;
  const readyRef = useRef(ready);
  useEffect(() => {
    readyRef.current = ready;
  });
  // The list on screen belongs to the settled filter; while a new one is settling, scrolling must not page the old one further.
  const loadMoreFiltered = useCallback(() => {
    if (readyRef.current) loadMorePages();
  }, [loadMorePages]);
  const reloadFiltered = useCallback(async () => {
    setReloadTick((n) => n + 1);
  }, []);

  if (!filtered) {
    return {
      items: provider.listings,
      hasMore: provider.hasMore,
      loading: false,
      loadingMore: provider.loadingMore,
      error: null,
      moreFailed: provider.moreFailed,
      loadMore: provider.loadMore,
      retryMore: provider.retryMore,
      reload: provider.reload,
    };
  }

  return {
    items: first ? pages.items : [],
    hasMore: ready ? pages.hasMore : false,
    loading: !ready,
    loadingMore: ready ? pages.loadingMore : false,
    error: ready ? first.error : null,
    moreFailed: ready ? pages.moreFailed : false,
    loadMore: loadMoreFiltered,
    retryMore: pages.retryMore,
    reload: reloadFiltered,
  };
}

/** "12" or "100+": what a saved search matches right now, asked of the server. `null` until it answers or when it cannot. */
export function useMatchCount(query: ListingQuery): string | null {
  const key = feedFilterParams(query);
  const queryRef = useRef(query);
  useEffect(() => {
    queryRef.current = query;
  });
  const [answer, setAnswer] = useState<{ key: string; label: string } | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { count, capped } = await fetchMatchCount(queryRef.current);
        if (active) setAnswer({ key, label: capped ? `${count}+` : String(count) });
      } catch {
        if (active) setAnswer(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [key]);

  return answer?.key === key ? answer.label : null;
}
