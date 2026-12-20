import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { captureError } from '@/lib/telemetry';
import { createFeedLoader, type FeedLoader, type FeedPage, type FeedSnapshot } from '@/lib/feed-loader';

export interface FeedPages<T> {
  /** The first page followed by every page loaded since, each listing once. */
  items: T[];
  /** Another page is there to load. */
  hasMore: boolean;
  loadingMore: boolean;
  /** The last request for a further page failed: the list stops asking until `retryMore`. */
  moreFailed: boolean;
  /**
   * Start a new list from `first` (a first page, a reload, a new filter): any page still in flight for the old one is dropped.
   * `alsoShown` are ids on screen outside `first` (the Premium strip) that a later page must not repeat.
   */
  reset: (first: T[], nextCursor: string | null, fetchPage: (cursor: string) => Promise<FeedPage<T>>, source?: string, alsoShown?: readonly string[]) => void;
  /** For `onEndReached`: the next page, unless one is already coming or the last one failed. Call it as often as the list likes. */
  loadMore: () => void;
  /** For the Retry button: asks the failed page again. */
  retryMore: () => void;
}

/**
 * The pages after the first of one feed, on `lib/feed-loader.ts`: the same rules as the web list (one request at a time, none after the
 * list was replaced, no listing twice). The caller fetches the first page itself (it knows the filters and has its own loading and
 * error states) and hands it to `reset`; everything after is here, so the home feed and the filtered feed page identically.
 */
export function useFeedPages<T extends { id: string }>(): FeedPages<T> {
  const [first, setFirst] = useState<T[]>([]);
  const [snap, setSnap] = useState<FeedSnapshot<T> | null>(null);
  const loader = useRef<FeedLoader<T> | null>(null);

  const reset = useCallback<FeedPages<T>['reset']>((firstPage, nextCursor, fetchPage, source = 'feed', alsoShown = []) => {
    loader.current?.dispose();
    const next = createFeedLoader<T>({
      fetchPage,
      cursor: nextCursor,
      knownIds: [...firstPage.map((item) => item.id), ...alsoShown],
      // The pages already loaded stay on screen; the footer offers Retry. The error still goes to telemetry.
      onError: (error) => captureError(error, { feed: source, page: 'more' }),
      onChange: (s) => {
        if (loader.current === next) setSnap(s);
      },
    });
    loader.current = next;
    setFirst(firstPage);
    setSnap(next.snapshot());
  }, []);

  useEffect(
    () => () => {
      loader.current?.dispose();
      loader.current = null;
    },
    [],
  );

  const loadMore = useCallback(() => {
    const current = loader.current;
    // A failed page is retried by the person, not by the list: it would otherwise ask again each time its footer changes size.
    if (!current || current.snapshot().status === 'error') return;
    void current.load();
  }, []);
  const retryMore = useCallback(() => {
    void loader.current?.load();
  }, []);

  const items = useMemo(() => (snap && snap.items.length > 0 ? [...first, ...snap.items] : first), [first, snap]);
  return {
    items,
    hasMore: snap?.cursor != null,
    loadingMore: snap?.status === 'loading',
    moreFailed: snap?.status === 'error',
    reset,
    loadMore,
    retryMore,
  };
}
