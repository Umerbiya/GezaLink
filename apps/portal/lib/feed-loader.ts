/**
 * The paging rules of an infinite list, with no React in them: one request at a time, none after the list is gone, no listing twice.
 *
 * `LoadMoreListings` wires this to state. It lives apart so the rules the visitor can break by scrolling fast, or by changing a filter
 * while a page is on its way, are tested directly (`feed-loader.test.ts`) instead of through a browser.
 *
 * - **One request at a time.** `load()` while a page is loading (or when the list has ended) does nothing and returns the page already
 *   on its way. The guard is a field read synchronously, not React state: two intersection callbacks that fire before a re-render both
 *   see it.
 * - **Nothing stale.** After `dispose()` (the filters changed, so the list was dropped) an answer that arrives late is discarded.
 * - **No duplicates.** A listing already shown, on the server-rendered page or an earlier one, is dropped from a later page: a listing
 *   can be renewed (and move in the order) between two requests.
 * - **A cursor that does not move is the end.** A server that answered the cursor it was given would loop the list forever.
 */

export interface FeedPage<T> {
  items: T[];
  nextCursor: string | null;
}

export type FeedStatus = 'idle' | 'loading' | 'error';

export interface FeedSnapshot<T> {
  /** The listings loaded by this loader, after the ones the server rendered. */
  items: T[];
  /** Where the next page starts; `null` is the end of the results. */
  cursor: string | null;
  status: FeedStatus;
  /** Pages this loader has appended (a restored list counts its own). */
  pages: number;
}

export interface FeedLoaderOptions<T extends { id: string }> {
  fetchPage: (cursor: string) => Promise<FeedPage<T>>;
  onChange: (snapshot: FeedSnapshot<T>) => void;
  /** A page that failed (the loader stops and reports `status: 'error'`); for telemetry. Not called after `dispose()`. */
  onError?: (error: unknown) => void;
  cursor: string | null;
  /** Ids already on screen (the server-rendered page, the Premium strip). */
  knownIds?: readonly string[];
  /** A restored list: the pages a visitor had loaded before leaving. */
  items?: readonly T[];
  pages?: number;
}

export interface FeedLoader<T> {
  /** Loads the next page; resolves when it has landed (or failed). Safe to call at any time and as often as you like. */
  load(): Promise<void>;
  snapshot(): FeedSnapshot<T>;
  /** The list is gone: no further change is reported. */
  dispose(): void;
}

export function createFeedLoader<T extends { id: string }>(options: FeedLoaderOptions<T>): FeedLoader<T> {
  const seen = new Set<string>(options.knownIds ?? []);
  let items: T[] = [];
  for (const item of options.items ?? []) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      items.push(item);
    }
  }
  let cursor = options.cursor;
  let status: FeedStatus = 'idle';
  let pages = options.pages ?? 0;
  let disposed = false;
  let inFlight: Promise<void> | null = null;

  const snapshot = (): FeedSnapshot<T> => ({ items, cursor, status, pages });
  const emit = () => {
    if (!disposed) options.onChange(snapshot());
  };

  async function run(from: string): Promise<void> {
    status = 'loading';
    emit();
    try {
      const page = await options.fetchPage(from);
      if (disposed) return;
      const fresh = page.items.filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      items = fresh.length > 0 ? [...items, ...fresh] : items;
      cursor = page.nextCursor === from ? null : page.nextCursor;
      pages += 1;
      status = 'idle';
    } catch (error) {
      if (disposed) return;
      status = 'error';
      options.onError?.(error);
    }
    emit();
  }

  return {
    load() {
      if (disposed || cursor === null) return Promise.resolve();
      if (inFlight) return inFlight;
      // Cleared from a microtask, after the assignment below, even if `fetchPage` threw before its first `await`.
      const request: Promise<void> = run(cursor).finally(() => {
        if (inFlight === request) inFlight = null;
      });
      inFlight = request;
      return request;
    },
    snapshot,
    dispose() {
      disposed = true;
    },
  };
}

/** Pages kept for Back: a list longer than this is not saved (the entry from before it stays), so one tab's storage cannot fill up. */
export const FEED_CACHE_MAX_ITEMS = 240;

/** What a visitor sees after the last page: only once they have scrolled past the first, so a three-listing search stays quiet. */
export function showEndOfResults(snapshot: Pick<FeedSnapshot<unknown>, 'cursor' | 'status' | 'items'>): boolean {
  return snapshot.cursor === null && snapshot.status !== 'error' && snapshot.items.length > 0;
}
