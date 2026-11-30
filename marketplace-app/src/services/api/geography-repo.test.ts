import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fetchCities } from '@/services/api/geography-repo';

type Reply = { data: unknown; error: { message: string } | null };
const mockContract = jest.fn<(name: string, input?: unknown) => Promise<Reply>>();
jest.mock('@/lib/api', () => ({
  apiClient: {
    contract: (name: string, input?: unknown) => mockContract(name, input),
  },
}));

beforeEach(() => {
  mockContract.mockReset();
});

describe('fetchCities (contract-first pilot, R7)', () => {
  it('calls the locations.listCities contract and maps the rows', async () => {
    mockContract.mockResolvedValue({
      data: [{ id: 'c1', name: 'Addis Ababa' }],
      error: null,
    });

    await expect(fetchCities()).resolves.toEqual([{ id: 'c1', name: 'Addis Ababa' }]);
    expect(mockContract).toHaveBeenCalledWith('locations.listCities', undefined);
  });

  it('throws the client error so callers keep their existing catch', async () => {
    mockContract.mockResolvedValue({ data: null, error: { message: 'network_error' } });
    await expect(fetchCities()).rejects.toEqual({ message: 'network_error' });
  });
});
