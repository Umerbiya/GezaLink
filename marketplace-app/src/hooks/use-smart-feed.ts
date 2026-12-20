import { useCallback, useEffect, useRef, useState } from 'react';

import { useFeedPages } from '@/hooks/use-feed-pages';
import { searchKey, type SearchSort } from '@/lib/search-query';
import { fetchSmartPage, type SearchInterpretation } from '@/services/api/search-repo';
import type { ListingQuery } from '@/services/listings';
import type { Property } from '@/types/property';

const DEBOUNCE_MS = 250;

interface SmartFirst {
  key: string;
  premium: Property[];
  total: number;
  interpretation: SearchInterpretation | null;
  error: unknown;
}

export interface SmartFeed {
  items: Property[];
  /** The labelled Premium strip of page 1 (the server's: every filter matched), never repeated in `items`. */
  premium: Property[];
  /** Every match, the strip included. */
  total: number;
  interpretation: SearchInterpretation | null;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: unknown;
  /** A further page failed: the list stops asking until `retryMore`. */
  moreFailed: boolean;
  /** For `onEndReached`: safe to call as often as the list likes. */
  loadMore: () => void;
  retryMore: () => void;
  reload: () => Promise<void>;
}

/**
 * The smart search's pages for `query` (flag `v2_smart_search`): 10 at a time by the server's cursor, debounced while someone types, and
 * the old list kept on screen until the first page of a new search lands. The pages after the first are the shared loader's
 * (`useFeedPages`): one request at a time, none for a search that has been replaced, no listing twice. `enabled` false does nothing (the
 * legacy feed is shown).
 */
export function useSmartFeed(query: ListingQuery, sort: SearchSort, enabled: boolean): SmartFeed {
  const key = searchKey(query, sort);
  const [settledKey, setSettledKey] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setSettledKey(key), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key]);

  const latest = useRef({ query, sort });
  useEffect(() => {
    latest.current = { query, sort };
  });

  const pages = useFeedPages<Property>();
  const { reset, loadMore: loadMorePages } = pages;
  const [first, setFirst] = useState<SmartFirst | null>(null);
  const firstKey = useRef<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    // Later pages are asked with the search this first page was asked with: the cursor is an offset into ITS results.
    const { query: q, sort: s } = latest.current;
    void (async () => {
      try {
        const page = await fetchSmartPage(q, s);
        if (!active) return;
        // The strip is page 1's alone and never repeated below, so it is known to the loader as already shown.
        reset(
          page.items,
          page.nextCursor,
          async (cursor) => {
            const next = await fetchSmartPage(q, s, cursor);
            return { items: next.items, nextCursor: next.nextCursor };
          },
          'smart-feed',
          page.premium.map((p) => p.id),
        );
        firstKey.current = settledKey;
        setFirst({ key: settledKey, premium: page.premium, total: page.total, interpretation: page.interpretation, error: null });
      } catch (error) {
        if (!active) return;
        const keep = firstKey.current === settledKey;
        if (!keep) {
          reset([], null, () => Promise.reject(error), 'smart-feed');
          firstKey.current = settledKey;
        }
        setFirst((prev) => ({
          key: settledKey,
          premium: keep && prev ? prev.premium : [],
          total: keep && prev ? prev.total : 0,
          interpretation: keep && prev ? prev.interpretation : null,
          error,
        }));
      }
    })();
    return () => {
      active = false;
    };
  }, [enabled, settledKey, tick, reset]);

  const ready = first != null && first.key === settledKey && settledKey === key;
  const readyRef = useRef(ready);
  useEffect(() => {
    readyRef.current = ready;
  });
  const loadMore = useCallback(() => {
    if (enabled && readyRef.current) loadMorePages();
  }, [enabled, loadMorePages]);
  const reload = useCallback(async () => {
    setTick((n) => n + 1);
  }, []);

  return {
    items: first ? pages.items : [],
    premium: ready ? first.premium : [],
    total: ready ? first.total : 0,
    interpretation: ready ? first.interpretation : null,
    hasMore: ready ? pages.hasMore : false,
    loading: enabled && !ready,
    loadingMore: ready ? pages.loadingMore : false,
    error: ready ? first.error : null,
    moreFailed: ready ? pages.moreFailed : false,
    loadMore,
    retryMore: pages.retryMore,
    reload,
  };
}
