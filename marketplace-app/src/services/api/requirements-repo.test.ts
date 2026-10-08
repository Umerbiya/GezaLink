import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cancelMyRequirement, fetchMyRequirements, mapRequirementRow, type RequirementRow } from '@/services/api/requirements-repo';

const mockCall = jest.fn<(name: string, args?: unknown) => Promise<{ data: unknown; error: { message: string } | null }>>();
jest.mock('@/lib/api', () => ({ apiClient: { call: (name: string, args?: unknown) => mockCall(name, args) } }));


const row = (over: Partial<RequirementRow> = {}): RequirementRow => ({
  id: 'req-1',
  status: 'active',
  purpose: 'rent',
  property_types: ['apartment'],
  city_name: 'Addis Ababa',
  budget_min: '20000.00',
  budget_max: '40000.00',
  bedrooms_min: 2,
  areas: [{ id: 's1', name: 'Bole' }],
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-02T00:00:00Z',
  advisor: { id: 'adv-1', name: 'Selam T.', phone: '+251911000000', avatar_url: null },
  open_showings: 1,
  total_showings: 2,
  open_offers: 0,
  total_offers: 1,
  shortlisted_listings: 4,
  ...over,
});

beforeEach(() => {
  mockCall.mockReset();
});

describe('mapRequirementRow', () => {
  it('maps every field of get_my_requirements, advisor card included', () => {
    expect(mapRequirementRow(row())).toEqual({
      id: 'req-1',
      status: 'active',
      purpose: 'rent',
      propertyTypes: ['apartment'],
      cityName: 'Addis Ababa',
      budgetMin: '20000.00',
      budgetMax: '40000.00',
      bedroomsMin: 2,
      areas: [{ id: 's1', name: 'Bole' }],
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-02T00:00:00Z',
      advisor: { id: 'adv-1', name: 'Selam T.', phone: '+251911000000', avatarUrl: null },
      openShowings: 1,
      totalShowings: 2,
      openOffers: 0,
      totalOffers: 1,
      shortlistedListings: 4,
    });
  });

  it('keeps money as the server’s decimal string', () => {
    expect(typeof mapRequirementRow(row()).budgetMin).toBe('string');
  });

  it('tolerates a requirement with no advisor yet and unset criteria', () => {
    const r = mapRequirementRow(
      row({ advisor: null, purpose: null, property_types: null, areas: null, budget_min: null, budget_max: null, bedrooms_min: null }),
    );
    expect(r.advisor).toBeNull();
    expect(r.purpose).toBeNull();
    expect(r.propertyTypes).toEqual([]);
    expect(r.areas).toEqual([]);
    expect(r.budgetMin).toBeNull();
    expect(r.bedroomsMin).toBeNull();
  });
});

describe('fetchMyRequirements', () => {
  it('calls get_my_requirements and maps the rows', async () => {
    mockCall.mockResolvedValue({ data: [row({ id: 'a' }), row({ id: 'b' })], error: null });
    const list = await fetchMyRequirements();
    expect(mockCall).toHaveBeenCalledWith('get_my_requirements', undefined);
    expect(list.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('returns an empty list for a null payload', async () => {
    mockCall.mockResolvedValue({ data: null, error: null });
    expect(await fetchMyRequirements()).toEqual([]);
  });

  it('throws the server error so the screen shows a failure, not "no requests"', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'not_a_customer' } });
    await expect(fetchMyRequirements()).rejects.toEqual({ message: 'not_a_customer' });
  });
});

describe('cancelMyRequirement', () => {
  it('sends the requirement id', async () => {
    mockCall.mockResolvedValue({ data: { id: 'a', status: 'cancelled' }, error: null });
    await cancelMyRequirement('a');
    expect(mockCall).toHaveBeenCalledWith('cancel_my_requirement', { p_requirement_id: 'a' });
  });

  it('surfaces requirement_not_active verbatim', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'requirement_not_active' } });
    await expect(cancelMyRequirement('a')).rejects.toEqual({ message: 'requirement_not_active' });
  });
});
