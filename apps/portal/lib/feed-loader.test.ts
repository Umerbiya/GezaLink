import { describe, expect, it } from 'vitest';

import { createFeedLoader, FEED_CACHE_MAX_ITEMS, showEndOfResults, type FeedPage, type FeedSnapshot } from './feed-loader';

interface Item {
  id: string;
}
const item = (n: number): Item => ({ id: `l${n}` });
const range = (from: number, to: number): Item[] => Array.from({ length: to - from + 1 }, (_, i) => item(from + i));

/** A server that answers pages on demand, so a test decides when each request finishes. */
function fakeServer(pages: Record<string, FeedPage<Item>>) {
  const calls: string[] = [];
  const waiting: Array<() => void> = [];
  let gate: Promise<void> | null = null;
  return {
    calls,
    hold() {
      gate = new Promise<void>((resolve) => waiting.push(resolve));
    },
    release() {
      gate = null;
      waiting.splice(0).forEach((r) => r());
    },
    fetchPage: async (cursor: string): Promise<FeedPage<Item>> => {
      calls.push(cursor);
      if (gate) await gate;
      const page = pages[cursor];
      if (!page) throw new Error('boom');
      return page;
    },
  };
}

function loaderFor(server: ReturnType<typeof fakeServer>, over: Partial<Parameters<typeof createFeedLoader<Item>>[0]> = {}) {
  const changes: FeedSnapshot<Item>[] = [];
  const loader = createFeedLoader<Item>({
    fetchPage: server.fetchPage,
    onChange: (s) => changes.push(s),
    cursor: 'c1',
    knownIds: range(1, 12).map((i) => i.id),
    ...over,
  });
  return { loader, changes };
}

describe('createFeedLoader', () => {
  it('appends a page and moves the cursor on', async () => {
    const server = fakeServer({ c1: { items: range(13, 24), nextCursor: 'c2' } });
    const { loader, changes } = loaderFor(server);
    await loader.load();
    expect(loader.snapshot()).toMatchObject({ cursor: 'c2', status: 'idle', pages: 1 });
    expect(loader.snapshot().items.map((i) => i.id)).toEqual(range(13, 24).map((i) => i.id));
    expect(changes.map((c) => c.status)).toEqual(['loading', 'idle']);
  });

  it('many load() calls while a page is on its way are one request (duplicate-request protection)', async () => {
    const server = fakeServer({ c1: { items: range(13, 24), nextCursor: 'c2' } });
    server.hold();
    const { loader } = loaderFor(server);
    const calls = [loader.load(), loader.load(), loader.load()];
    loader.load();
    server.release();
    await Promise.all(calls);
    expect(server.calls).toEqual(['c1']);
    expect(loader.snapshot().pages).toBe(1);
  });

  it('asks the next cursor only after the first has landed, never the same one twice', async () => {
    const server = fakeServer({
      c1: { items: range(13, 24), nextCursor: 'c2' },
      c2: { items: range(25, 36), nextCursor: null },
    });
    const { loader } = loaderFor(server);
    await loader.load();
    await loader.load();
    await loader.load(); // the end: nothing to ask
    await loader.load();
    expect(server.calls).toEqual(['c1', 'c2']);
    expect(loader.snapshot()).toMatchObject({ cursor: null, pages: 2 });
  });

  it('does nothing once the results have ended, and when it never had a cursor', async () => {
    const server = fakeServer({});
    const { loader, changes } = loaderFor(server, { cursor: null });
    await loader.load();
    expect(server.calls).toEqual([]);
    expect(changes).toEqual([]);
  });

  it('drops a listing that is already on screen (the server page, or an earlier one)', async () => {
    const server = fakeServer({
      c1: { items: [item(12), item(13), item(14)], nextCursor: 'c2' }, // 12 was on the server-rendered page
      c2: { items: [item(14), item(15)], nextCursor: null }, // 14 moved: it was renewed in between
    });
    const { loader } = loaderFor(server);
    await loader.load();
    await loader.load();
    expect(loader.snapshot().items.map((i) => i.id)).toEqual(['l13', 'l14', 'l15']);
  });

  it('a page that is all duplicates still advances the cursor', async () => {
    const server = fakeServer({ c1: { items: [item(1), item(2)], nextCursor: 'c2' } });
    const { loader } = loaderFor(server);
    await loader.load();
    expect(loader.snapshot()).toMatchObject({ items: [], cursor: 'c2', status: 'idle' });
  });

  it('a cursor that did not move is the end, not a loop', async () => {
    const server = fakeServer({ c1: { items: range(13, 14), nextCursor: 'c1' } });
    const { loader } = loaderFor(server);
    await loader.load();
    expect(loader.snapshot().cursor).toBeNull();
  });

  it('discards an answer that arrives after the list was dropped (the filters changed)', async () => {
    const server = fakeServer({ c1: { items: range(13, 24), nextCursor: 'c2' } });
    server.hold();
    const { loader, changes } = loaderFor(server);
    const pending = loader.load();
    const seen = changes.length;
    loader.dispose();
    server.release();
    await pending;
    expect(changes).toHaveLength(seen); // nothing reported after dispose
    expect(loader.snapshot().items).toEqual([]);
    await loader.load();
    expect(server.calls).toEqual(['c1']); // and a disposed loader asks for nothing more
  });

  it('a fetch that throws before its first await is a failure, not a stuck loader', async () => {
    let attempts = 0;
    const { loader } = loaderFor(fakeServer({}), {
      fetchPage: ((): Promise<FeedPage<Item>> => {
        attempts += 1;
        if (attempts === 1) throw new Error('sync');
        return Promise.resolve({ items: range(13, 14), nextCursor: null });
      }) as never,
    });
    await loader.load();
    expect(loader.snapshot().status).toBe('error');
    await loader.load();
    expect(loader.snapshot()).toMatchObject({ status: 'idle', pages: 1 });
  });

  it('keeps what it had on a failure, stops, and retries the same cursor', async () => {
    const pages: Record<string, FeedPage<Item>> = {};
    const server = fakeServer(pages);
    const { loader } = loaderFor(server);
    await loader.load(); // c1 unknown: the request fails
    expect(loader.snapshot()).toMatchObject({ status: 'error', cursor: 'c1', items: [], pages: 0 });

    pages.c1 = { items: range(13, 24), nextCursor: null };
    await loader.load(); // the retry
    expect(server.calls).toEqual(['c1', 'c1']);
    expect(loader.snapshot()).toMatchObject({ status: 'idle', cursor: null, pages: 1 });
    expect(loader.snapshot().items).toHaveLength(12);
  });

  it('reports the failure to onError, once, and not after dispose', async () => {
    const errors: unknown[] = [];
    const { loader } = loaderFor(fakeServer({}), { onError: (e) => errors.push(e) });
    await loader.load();
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('boom');

    const late: unknown[] = [];
    const server = fakeServer({});
    server.hold();
    const { loader: gone } = loaderFor(server, { onError: (e) => late.push(e) });
    const pending = gone.load();
    gone.dispose();
    server.release();
    await pending;
    expect(late).toEqual([]);
  });

  it('a failed page does not lose the pages before it', async () => {
    const server = fakeServer({ c1: { items: range(13, 24), nextCursor: 'c2' } });
    const { loader } = loaderFor(server);
    await loader.load();
    await loader.load(); // c2 fails
    expect(loader.snapshot()).toMatchObject({ status: 'error', cursor: 'c2', pages: 1 });
    expect(loader.snapshot().items).toHaveLength(12);
  });

  it('restores a list the visitor had loaded, without asking for it again', async () => {
    const server = fakeServer({ c3: { items: range(37, 48), nextCursor: null } });
    const { loader } = loaderFor(server, { cursor: 'c3', items: range(13, 36), pages: 2 });
    expect(loader.snapshot()).toMatchObject({ pages: 2, cursor: 'c3', status: 'idle' });
    expect(loader.snapshot().items).toHaveLength(24);
    await loader.load();
    expect(server.calls).toEqual(['c3']);
    expect(loader.snapshot().items).toHaveLength(36);
  });

  it('holds a large feed: 5,000 listings in 417 pages, none twice, one request at a time', async () => {
    const pageSize = 12;
    const all = range(1, 5000);
    const pages: Record<string, FeedPage<Item>> = {};
    for (let p = 0; p * pageSize < all.length; p++) {
      const slice = all.slice(p * pageSize, (p + 1) * pageSize);
      pages[`c${p}`] = { items: slice, nextCursor: (p + 1) * pageSize < all.length ? `c${p + 1}` : null };
    }
    const server = fakeServer(pages);
    const { loader } = loaderFor(server, { cursor: 'c1', knownIds: pages.c0.items.map((i) => i.id) });
    let guard = 0;
    while (loader.snapshot().cursor !== null && guard++ < 1000) await Promise.all([loader.load(), loader.load()]);
    expect(loader.snapshot().items).toHaveLength(5000 - pageSize);
    expect(new Set(loader.snapshot().items.map((i) => i.id)).size).toBe(5000 - pageSize);
    expect(server.calls).toHaveLength(Object.keys(pages).length - 1); // no request twice
  });
});

describe('showEndOfResults', () => {
  const s = (cursor: string | null, status: 'idle' | 'loading' | 'error', n: number) => ({ cursor, status, items: Array.from({ length: n }, (_, i) => i) });
  it('says so after the last page, once the visitor has scrolled past the first', () => {
    expect(showEndOfResults(s(null, 'idle', 12))).toBe(true);
  });
  it('is quiet while more is coming, after a failure, and for a list that never had a second page', () => {
    expect(showEndOfResults(s('c2', 'idle', 12))).toBe(false);
    expect(showEndOfResults(s(null, 'error', 12))).toBe(false);
    expect(showEndOfResults(s(null, 'idle', 0))).toBe(false);
  });
});

describe('FEED_CACHE_MAX_ITEMS', () => {
  it('is a whole number of 12-listing pages', () => {
    expect(FEED_CACHE_MAX_ITEMS % 12).toBe(0);
  });
});
