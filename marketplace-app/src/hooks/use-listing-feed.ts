import { useCallback, useEffect, useRef, useState } from 'react';

import { useListings } from '@/providers/listings-provider';
import {
  FEED_MAX_OFFSET,
  FEED_PAGE_SIZE,
  type FeedSort,
  feedFilterParams,
  fetchListingsPage,
  fetchMatchCount,
  hasFeedFilters,
} from '@/services/api/listings-repo';
import type { ListingQuery } from '@/services/listings';
import type { Property } from '@/types/property';

const FILTER_DEBOUNCE_MS = 250;

interface FilteredFeed {
  /** The `feedFilterParams` string these pages answer. */
  key: string;
  items: Property[];
  hasMore: boolean;
  pages: number;
  error: unknown;
  loadingMore: boolean;
}

export interface ListingFeed {
  items: Property[];
  hasMore: boolean;
  /** The first page for the current filters is still being fetched (the old items stay on screen until it lands). */
  loading: boolean;
  loadingMore: boolean;
  /** The last fetch for the current filters failed. */
  error: unknown;
  loadMore: () => Promise<void>;
  reload: () => Promise<void>;
}

/**
 * The listings a screen shows for `query`: with no filter, the provider's own pages of the feed; with one, pages the
 * server filters and orders (`GET /v1/listings?<filters>`) instead of the phone filtering what it downloaded (PERF-001).
 * The filtered pages load 50 at a time like the feed, and a new filter shows the old list until its first page arrives.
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

  const [feed, setFeed] = useState<FilteredFeed | null>(null);
  const reloadCount = useRef(0);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!settledKey) return;
    let active = true;
    void (async () => {
      try {
        const page = await fetchListingsPage(0, queryRef.current, sortRef.current);
        if (!active) return;
        setFeed({ key: settledKey, items: page.items, hasMore: page.hasMore, pages: 1, error: null, loadingMore: false });
      } catch (error) {
        if (!active) return;
        setFeed((prev) => ({
          key: settledKey,
          items: prev?.key === settledKey ? prev.items : [],
          hasMore: false,
          pages: 1,
          error,
          loadingMore: false,
        }));
      }
    })();
    return () => {
      active = false;
    };
  }, [settledKey, reloadTick]);

  const loadMoreFiltered = useCallback(async () => {
    const current = feed;
    const offset = (current?.pages ?? 1) * FEED_PAGE_SIZE;
    if (!current || current.key !== settledKey || !current.hasMore || current.loadingMore || offset > FEED_MAX_OFFSET) return;
    const startedAt = reloadCount.current;
    setFeed({ ...current, loadingMore: true });
    try {
      const page = await fetchListingsPage(offset, queryRef.current, sortRef.current);
      if (startedAt !== reloadCount.current) return;
      setFeed((prev) => {
        if (!prev || prev.key !== current.key) return prev;
        const seen = new Set(prev.items.map((p) => p.id));
        const pages = prev.pages + 1;
        return {
          ...prev,
          items: [...prev.items, ...page.items.filter((p) => !seen.has(p.id))],
          hasMore: page.hasMore && pages * FEED_PAGE_SIZE <= FEED_MAX_OFFSET,
          pages,
          loadingMore: false,
        };
      });
    } catch {
      setFeed((prev) => (prev ? { ...prev, loadingMore: false } : prev));
    }
  }, [feed, settledKey]);

  const reloadFiltered = useCallback(async () => {
    reloadCount.current += 1;
    setReloadTick((n) => n + 1);
  }, []);

  if (!filtered) {
    return {
      items: provider.listings,
      hasMore: provider.hasMore,
      loading: false,
      loadingMore: provider.loadingMore,
      error: null,
      loadMore: provider.loadMore,
      reload: provider.reload,
    };
  }

  const ready = feed != null && feed.key === settledKey && settledKey === key;
  return {
    items: feed?.items ?? [],
    hasMore: ready ? feed.hasMore : false,
    loading: !ready,
    loadingMore: feed?.loadingMore ?? false,
    error: ready ? feed.error : null,
    loadMore: loadMoreFiltered,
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
