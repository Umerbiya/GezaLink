import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { FEED_PAGE_SIZE, feedFilterParams, fetchListingsPage, hasFeedFilters } from '@/services/api/listings-repo';

type Reply = { data: unknown; error: { message: string } | null };
const mockRequest = jest.fn<(method: string, path: string) => Promise<Reply>>();
jest.mock('@/lib/api', () => ({
  apiClient: { request: (method: string, path: string) => mockRequest(method, path) },
}));

const row = (n: number) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  title: `Listing ${n}`,
  price: 1000 + n,
  property_type: 'apartment',
  purpose: 'rent',
  subcity_name: 'Bole',
  city_name: 'Addis Ababa',
  created_at: '2026-01-01T00:00:00Z',
});

beforeEach(() => {
  mockRequest.mockReset();
});

describe('fetchListingsPage', () => {
  const PAGE = FEED_PAGE_SIZE;

  it('is 10 a page', () => {
    expect(FEED_PAGE_SIZE).toBe(10);
  });

  it('marks the request as a keyset client (v=3), asks for the first page with no cursor, and fetches the photos of exactly that page', async () => {
    const rows = Array.from({ length: PAGE }, (_, i) => row(i));
    mockRequest.mockImplementation(async (_m, path) => ({ data: path.startsWith('/listings?') ? rows : [], error: null }));
    const page = await fetchListingsPage(null, { types: ['House'], priceMax: 90000 }, 'newest');

    const [, feedPath] = mockRequest.mock.calls[0];
    expect(feedPath).toBe('/listings?v=3&limit=10&type=house&price_max=90000&sort=newest');
    expect(feedPath).not.toContain('offset');
    const [, mediaPath] = mockRequest.mock.calls[1];
    expect(mediaPath.startsWith('/listings/media?v=2&ids=')).toBe(true);
    expect(mediaPath.split('ids=')[1].split(',')).toHaveLength(PAGE);
    expect(page.items).toHaveLength(PAGE);
  });

  it('the next page starts at the cursor the last row carried, URL-encoded, with the same filters', async () => {
    const rows = Array.from({ length: PAGE }, (_, i) => ({ ...row(i), ...(i === PAGE - 1 ? { next_cursor: 'abc_-123' } : {}) }));
    mockRequest.mockImplementation(async (_m, path) => ({ data: path.startsWith('/listings?') ? rows : [], error: null }));
    const first = await fetchListingsPage();
    expect(first).toMatchObject({ nextCursor: 'abc_-123', hasMore: true });

    mockRequest.mockClear();
    await fetchListingsPage(first.nextCursor, { purpose: 'rent' });
    expect(mockRequest.mock.calls[0][1]).toBe('/listings?v=3&limit=10&cursor=abc_-123&purpose=rent');
    await fetchListingsPage('a b+c/=', {});
    expect(mockRequest.mock.calls[2][1]).toContain('cursor=a%20b%2Bc%2F%3D');
  });

  it('a full page without a cursor is the end (the server says so, not the row count)', async () => {
    const rows = Array.from({ length: PAGE }, (_, i) => row(i));
    mockRequest.mockImplementation(async (_m, path) => ({ data: path.startsWith('/listings?') ? rows : [], error: null }));
    expect(await fetchListingsPage()).toMatchObject({ nextCursor: null, hasMore: false });
  });

  it('the cursor is not part of the listing', async () => {
    mockRequest.mockImplementation(async (_m, path) => ({
      data: path.startsWith('/listings?') ? [{ ...row(1), next_cursor: 'zzz' }] : [],
      error: null,
    }));
    const page = await fetchListingsPage();
    expect(JSON.stringify(page.items[0])).not.toContain('zzz');
  });

  it('an empty page is the end and asks for no photos', async () => {
    mockRequest.mockResolvedValueOnce({ data: [], error: null });
    expect(await fetchListingsPage('some-cursor')).toEqual({ items: [], nextCursor: null, hasMore: false });
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('throws what the server said, so the provider can fall back to its cache', async () => {
    mockRequest.mockResolvedValueOnce({ data: null, error: { message: 'invalid_input' } });
    await expect(fetchListingsPage()).rejects.toEqual({ message: 'invalid_input' });
  });
});

describe('feedFilterParams', () => {
  it('is empty for no filter, so the unfiltered feed is the provider\'s own pages', () => {
    expect(feedFilterParams({})).toBe('');
    expect(hasFeedFilters({})).toBe(false);
    expect(hasFeedFilters({ types: [], text: '  ' })).toBe(false);
  });

  it('sends the active filters under the names the server reads', () => {
    const params = new URLSearchParams(
      feedFilterParams({
        text: ' bole ',
        types: ['Apartment', 'House'],
        purpose: 'rent',
        priceMin: 1000,
        priceMax: 50000,
        areaMin: 40,
        areaMax: 200,
        minBeds: 2,
        minBaths: 1,
        subcity: 'Bole',
      }),
    );
    expect(Object.fromEntries(params)).toEqual({
      q: 'bole',
      type: 'apartment,house',
      purpose: 'rent',
      price_min: '1000',
      price_max: '50000',
      area_min: '40',
      area_max: '200',
      min_beds: '2',
      min_baths: '1',
      subcity: 'Bole',
    });
  });

  it('keeps a zero bound (a price of 0 is a filter, not an absent one)', () => {
    expect(feedFilterParams({ priceMin: 0 })).toBe('price_min=0');
  });

  it('Newest is a filter, because the server orders the pages', () => {
    expect(feedFilterParams({}, 'newest')).toBe('sort=newest');
    expect(hasFeedFilters({}, 'newest')).toBe(true);
  });
});
