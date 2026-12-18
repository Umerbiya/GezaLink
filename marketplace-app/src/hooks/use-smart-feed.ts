import { useCallback, useEffect, useRef, useState } from 'react';

import { searchKey, type SearchSort } from '@/lib/search-query';
import { fetchSmartPage, type SearchInterpretation } from '@/services/api/search-repo';
import type { ListingQuery } from '@/services/listings';
import type { Property } from '@/types/property';

const DEBOUNCE_MS = 250;

interface SmartState {
  key: string;
  items: Property[];
  premium: Property[];
  total: number;
  cursor: string | null;
  interpretation: SearchInterpretation | null;
  error: unknown;
  loadingMore: boolean;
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
  loadMore: () => Promise<void>;
  reload: () => Promise<void>;
}

/**
 * The smart search's pages for `query` (flag `v2_smart_search`): 24 at a time by the server's cursor, debounced while someone types, and
 * the old list kept on screen until the first page of a new search lands. `enabled` false does nothing (the legacy feed is shown).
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

  const [state, setState] = useState<SmartState | null>(null);
  const [tick, setTick] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const gen = ++generation.current;
    void (async () => {
      try {
        const page = await fetchSmartPage(latest.current.query, latest.current.sort);
        if (gen !== generation.current) return;
        setState({
          key: settledKey,
          items: page.items,
          premium: page.premium,
          total: page.total,
          cursor: page.nextCursor,
          interpretation: page.interpretation,
          error: null,
          loadingMore: false,
        });
      } catch (error) {
        if (gen !== generation.current) return;
        setState((prev) => ({
          key: settledKey,
          items: prev?.key === settledKey ? prev.items : [],
          premium: prev?.key === settledKey ? prev.premium : [],
          total: prev?.key === settledKey ? prev.total : 0,
          cursor: null,
          interpretation: prev?.key === settledKey ? prev.interpretation : null,
          error,
          loadingMore: false,
        }));
      }
    })();
  }, [enabled, settledKey, tick]);

  const loadMore = useCallback(async () => {
    const current = state;
    if (!enabled || !current || current.key !== settledKey || !current.cursor || current.loadingMore) return;
    const gen = generation.current;
    setState({ ...current, loadingMore: true });
    try {
      const page = await fetchSmartPage(latest.current.query, latest.current.sort, current.cursor);
      if (gen !== generation.current) return;
      setState((prev) => {
        if (!prev || prev.key !== current.key) return prev;
        const seen = new Set([...prev.premium, ...prev.items].map((p) => p.id));
        return {
          ...prev,
          items: [...prev.items, ...page.items.filter((p) => !seen.has(p.id))],
          cursor: page.nextCursor,
          loadingMore: false,
        };
      });
    } catch {
      setState((prev) => (prev ? { ...prev, loadingMore: false } : prev));
    }
  }, [enabled, state, settledKey]);

  const reload = useCallback(async () => {
    setTick((n) => n + 1);
  }, []);

  const ready = state != null && state.key === settledKey && settledKey === key;
  return {
    items: state?.items ?? [],
    premium: ready ? state.premium : [],
    total: ready ? state.total : 0,
    interpretation: ready ? state.interpretation : null,
    hasMore: ready ? state.cursor != null : false,
    loading: enabled && !ready,
    loadingMore: state?.loadingMore ?? false,
    error: ready ? state.error : null,
    loadMore,
    reload,
  };
}
