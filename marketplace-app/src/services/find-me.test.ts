import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { submitFindMeRequest } from '@/services/find-me';
import type { SearchFilters } from '@/types/search';

type Reply = { data: unknown; error: { message: string } | null };
const mockCall = jest.fn<(name: string, args?: unknown) => Promise<Reply>>();
jest.mock('@/lib/api', () => ({ apiClient: { call: (name: string, args?: unknown) => mockCall(name, args) } }));
jest.mock('@/lib/device-id', () => ({ getDeviceId: async () => 'device-1' }));


const filters = { types: [], purpose: 'rent', subcity: 'Bole', priceMin: 50000, priceMax: 20000, minBeds: 2 } as unknown as SearchFilters;

beforeEach(() => {
  mockCall.mockReset();
});

describe('submitFindMeRequest', () => {
  it('returns the new requirement id', async () => {
    mockCall.mockResolvedValue({
      data: { request_id: 'req-1', requirement_id: 'req-1', property_request_id: 'req-1', merged: false },
      error: null,
    });
    const res = await submitFindMeRequest(filters, { contact: '0911000000' });
    expect(res).toEqual({ ok: true, requirementId: 'req-1' });
  });

  it('falls back to request_id from a server that predates requirement_id', async () => {
    mockCall.mockResolvedValue({ data: { request_id: 'req-9' }, error: null });
    expect((await submitFindMeRequest(filters, { contact: '0911000000' })).requirementId).toBe('req-9');
  });

  it('sends the brief with an inverted budget swapped and the sub-city as a name', async () => {
    mockCall.mockResolvedValue({ data: { requirement_id: 'req-1' }, error: null });
    await submitFindMeRequest(filters, { contact: '0911000000', notes: 'parking' });
    const [name, args] = mockCall.mock.calls[0] as [string, Record<string, unknown>];
    expect(name).toBe('create_find_me_request');
    expect(args).toMatchObject({
      p_contact: '0911000000',
      p_budget_min: 20000,
      p_budget_max: 50000,
      p_sub_city_name: 'Bole',
      p_notes: 'parking',
      p_device_id: 'device-1',
    });
  });

  it('explains contact_required', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'contact_required' } });
    const res = await submitFindMeRequest(filters, { contact: '' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/add a phone number/i);
  });

  it('explains rate_limited and gives generic copy otherwise', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'rate_limited' } });
    expect((await submitFindMeRequest(filters, { contact: 'x' })).error).toMatch(/too many requests/i);
    mockCall.mockResolvedValue({ data: null, error: { message: 'internal_error' } });
    expect((await submitFindMeRequest(filters, { contact: 'x' })).error).toMatch(/could not send/i);
  });
});
