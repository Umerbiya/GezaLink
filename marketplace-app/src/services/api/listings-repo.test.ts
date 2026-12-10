import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { feedFilterParams, fetchListingsPage, hasFeedFilters } from '@/services/api/listings-repo';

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
  it('marks the request as a paging client, asks for 50, and fetches the photos of exactly that page', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => row(i));
    mockRequest.mockImplementation(async (_m, path) => ({ data: path.startsWith('/listings?') ? rows : [], error: null }));
    const page = await fetchListingsPage(100, { types: ['House'], priceMax: 90000 }, 'newest');

    const [, feedPath] = mockRequest.mock.calls[0];
    expect(feedPath).toBe('/listings?v=2&limit=50&offset=100&type=house&price_max=90000&sort=newest');
    const [, mediaPath] = mockRequest.mock.calls[1];
    expect(mediaPath.startsWith('/listings/media?v=2&ids=')).toBe(true);
    expect(mediaPath.split('ids=')[1].split(',')).toHaveLength(50);
    expect(page.items).toHaveLength(50);
    expect(page.hasMore).toBe(true);
  });

  it('a short page is the end, and an empty one asks for no photos', async () => {
    mockRequest.mockResolvedValueOnce({ data: [row(1), row(2)], error: null }).mockResolvedValueOnce({ data: [], error: null });
    expect((await fetchListingsPage()).hasMore).toBe(false);
    mockRequest.mockReset();
    mockRequest.mockResolvedValueOnce({ data: [], error: null });
    expect(await fetchListingsPage(50)).toEqual({ items: [], hasMore: false });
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
