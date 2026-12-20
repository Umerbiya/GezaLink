import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { createFeedLoader, FEED_CACHE_MAX_ITEMS, showEndOfResults, type FeedSnapshot } from '@/lib/feed-loader';
import { FEED_PAGE_SIZE, fetchListingsPage } from '@/services/api/listings-repo';
import type { Property } from '@/types/property';

/**
 * The app's paging chain end to end, without React: the repo (`fetchListingsPage`, keyset cursor, 10 a page) feeding the shared loader
 * (`lib/feed-loader`, the file the web list runs). The server is a fake that behaves like `GET /v1/listings?v=3`: it pages by an
 * opaque cursor and puts `next_cursor` on the last row of a page that has a next one.
 */

type Reply = { data: unknown; error: { message: string } | null };
const mockRequest = jest.fn<(method: string, path: string) => Promise<Reply>>();
jest.mock('@/lib/api', () => ({
  apiClient: { request: (method: string, path: string) => mockRequest(method, path) },
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number) => ({
  id: id(n),
  title: `Listing ${n}`,
  price: 1000 + n,
  property_type: 'apartment',
  purpose: 'rent',
  subcity_name: 'Bole',
  city_name: 'Addis Ababa',
  created_at: '2026-01-01T00:00:00Z',
});

/** A feed of `total` listings. The cursor is the index after the last row of the page, base64url like the real one. */
function serve(total: number, opts: { failOn?: Set<string>; slow?: () => Promise<void> } = {}) {
  const feedCalls: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  mockRequest.mockImplementation(async (_method, path) => {
    if (path.startsWith('/listings/media')) return { data: [], error: null };
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      feedCalls.push(path);
      await opts.slow?.();
      const query = new URLSearchParams(path.split('?')[1]);
      const cursor = query.get('cursor');
      if (cursor && opts.failOn?.has(cursor)) return { data: null, error: { message: 'network request failed' } };
      const limit = Number(query.get('limit'));
      const from = cursor ? Number(Buffer.from(cursor, 'base64url').toString()) : 0;
      const rows = Array.from({ length: Math.max(0, Math.min(limit, total - from)) }, (_, i) => row(from + i));
      const next = from + limit;
      if (next < total && rows.length > 0) {
        (rows[rows.length - 1] as Record<string, unknown>).next_cursor = Buffer.from(String(next)).toString('base64url');
      }
      return { data: rows, error: null };
    } finally {
      inFlight -= 1;
    }
  });
  return { feedCalls, maxInFlight: () => maxInFlight };
}

beforeEach(() => {
  mockRequest.mockReset();
});

async function startList(snapshots: FeedSnapshot<Property>[] = []) {
  const first = await fetchListingsPage();
  const loader = createFeedLoader<Property>({
    fetchPage: (cursor) => fetchListingsPage(cursor),
    cursor: first.nextCursor,
    knownIds: first.items.map((p) => p.id),
    onChange: (s) => snapshots.push(s),
  });
  return { first, loader };
}

describe('the app\'s feed paging', () => {
  it('shows 10 listings first, then 10 more per request, to the end', async () => {
    const server = serve(45);
    const { first, loader } = await startList();
    expect(first.items).toHaveLength(FEED_PAGE_SIZE);
    expect(first.hasMore).toBe(true);

    const sizes: number[] = [];
    while (loader.snapshot().cursor !== null) {
      const before = loader.snapshot().items.length;
      await loader.load();
      sizes.push(loader.snapshot().items.length - before);
    }
    expect(sizes).toEqual([10, 10, 10, 5]);
    expect(first.items.length + loader.snapshot().items.length).toBe(45);
    expect(server.feedCalls).toHaveLength(5);
    expect(server.feedCalls.every((p) => p.includes('v=3') && p.includes('limit=10') && !p.includes('offset'))).toBe(true);
  });

  it('a feed that is exactly one page long has no second request', async () => {
    const server = serve(10);
    const { first, loader } = await startList();
    expect(first.hasMore).toBe(false);
    await loader.load();
    expect(server.feedCalls).toHaveLength(1);
  });

  it('onEndReached firing repeatedly while a page loads is one request', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const server = serve(100, { slow: () => gate });
    mockRequest.mockImplementationOnce(async () => ({ data: Array.from({ length: 10 }, (_, i) => ({ ...row(i), ...(i === 9 ? { next_cursor: Buffer.from('10').toString('base64url') } : {}) })), error: null }));
    mockRequest.mockImplementationOnce(async () => ({ data: [], error: null })); // the first page's media
    const { loader } = await startList();
    const taps = Array.from({ length: 8 }, () => loader.load());
    release();
    await Promise.all(taps);
    expect(server.feedCalls).toHaveLength(1); // the second page, once
    expect(server.maxInFlight()).toBe(1);
    expect(loader.snapshot().items).toHaveLength(10);
  });

  it('a failed page keeps the list, reports the error, and the retry asks the same cursor', async () => {
    const cursor10 = Buffer.from('10').toString('base64url');
    const fail = new Set([cursor10]);
    const server = serve(30, { failOn: fail });
    const errors: unknown[] = [];
    const first = await fetchListingsPage();
    const loader = createFeedLoader<Property>({
      fetchPage: (c) => fetchListingsPage(c),
      cursor: first.nextCursor,
      knownIds: first.items.map((p) => p.id),
      onChange: () => undefined,
      onError: (e) => errors.push(e),
    });
    await loader.load();
    expect(loader.snapshot()).toMatchObject({ status: 'error', cursor: cursor10, items: [] });
    expect(errors).toEqual([{ message: 'network request failed' }]);

    fail.clear();
    await loader.load();
    expect(loader.snapshot()).toMatchObject({ status: 'idle', pages: 1 });
    expect(loader.snapshot().items).toHaveLength(10);
    expect(server.feedCalls.filter((p) => p.includes(`cursor=${cursor10}`))).toHaveLength(2);
  });

  it('a listing the server repeats on a later page is shown once', async () => {
    serve(30);
    const first = await fetchListingsPage();
    const loader = createFeedLoader<Property>({
      fetchPage: async (cursor) => {
        const page = await fetchListingsPage(cursor);
        return { ...page, items: [first.items[0], ...page.items] }; // the first listing came round again
      },
      cursor: first.nextCursor,
      knownIds: first.items.map((p) => p.id),
      onChange: () => undefined,
    });
    await loader.load();
    const ids = [...first.items, ...loader.snapshot().items].map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('a replaced list drops the page that was on its way (a new filter)', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    serve(100, { slow: () => gate });
    mockRequest.mockImplementationOnce(async () => ({ data: Array.from({ length: 10 }, (_, i) => ({ ...row(i), ...(i === 9 ? { next_cursor: Buffer.from('10').toString('base64url') } : {}) })), error: null }));
    mockRequest.mockImplementationOnce(async () => ({ data: [], error: null }));
    const snapshots: FeedSnapshot<Property>[] = [];
    const { loader } = await startList(snapshots);
    const pending = loader.load();
    const seen = snapshots.length;
    loader.dispose(); // `reset` does this when the filters change
    release();
    await pending;
    expect(snapshots).toHaveLength(seen);
  });

  it('holds a 3,000-listing feed: 300 pages, none twice', async () => {
    serve(3000);
    const { first, loader } = await startList();
    let guard = 0;
    while (loader.snapshot().cursor !== null && guard++ < 1000) await Promise.all([loader.load(), loader.load()]);
    const ids = [...first.items, ...loader.snapshot().items].map((p) => p.id);
    expect(ids).toHaveLength(3000);
    expect(new Set(ids).size).toBe(3000);
    expect(loader.snapshot().pages).toBe(299);
  });

  it('says "all N listings" only after the last page of a list longer than one page', async () => {
    serve(25);
    const { loader } = await startList();
    expect(showEndOfResults(loader.snapshot())).toBe(false); // still more to load, nothing loaded yet
    while (loader.snapshot().cursor !== null) await loader.load();
    expect(showEndOfResults(loader.snapshot())).toBe(true);
    expect(FEED_CACHE_MAX_ITEMS).toBeGreaterThanOrEqual(FEED_PAGE_SIZE);
  });
});
