import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  closeListing,
  fetchMyListings,
  saveDraft,
  setListingMediaOrder,
  submitListing,
  updateListing,
} from '@/services/api/my-listings-repo';

type Reply = { data: unknown; error: { message: string } | null };
const mockContract = jest.fn<(name: string, input?: unknown) => Promise<Reply>>();
jest.mock('@/lib/api', () => ({
  apiClient: { contract: (name: string, input?: unknown) => mockContract(name, input) },
}));

beforeEach(() => {
  mockContract.mockReset();
  mockContract.mockResolvedValue({ data: { id: 'l1', status: 'draft' }, error: null });
});

describe('my listings repo', () => {
  it('saves a draft through the draft contract, id and fields as given', async () => {
    await saveDraft({ id: 'l1', title: 'Two bedroom apartment in Bole', price: 55000 });
    expect(mockContract).toHaveBeenCalledWith('listings.saveDraft', { id: 'l1', title: 'Two bedroom apartment in Bole', price: 55000 });
  });

  it('edits a listing with its id and only what changed', async () => {
    await updateListing('l1', { price: 60000 });
    expect(mockContract).toHaveBeenCalledWith('listings.update', { id: 'l1', price: 60000 });
  });

  it('asks for a page of listings, and for one status only when told to', async () => {
    mockContract.mockResolvedValue({ data: { items: [], has_more: false }, error: null });
    await fetchMyListings();
    expect(mockContract).toHaveBeenLastCalledWith('listings.listMine', { limit: 20, offset: 0 });
    await fetchMyListings({ status: 'paused', limit: 100, offset: 100 });
    expect(mockContract).toHaveBeenLastCalledWith('listings.listMine', { limit: 100, offset: 100, status: 'paused' });
  });

  it('calls the doors by name', async () => {
    await submitListing('l1');
    expect(mockContract).toHaveBeenLastCalledWith('listings.submit', { id: 'l1' });
    await closeListing('l1', 'rented');
    expect(mockContract).toHaveBeenLastCalledWith('listings.close', { id: 'l1', outcome: 'rented' });
    await setListingMediaOrder('l1', ['m2', 'm1']);
    expect(mockContract).toHaveBeenLastCalledWith('listings.setMediaOrder', { id: 'l1', ids: ['m2', 'm1'] });
  });

  it('throws the error with its bare code when the server refuses', async () => {
    mockContract.mockResolvedValue({ data: null, error: { message: 'phone_not_verified' } });
    await expect(submitListing('l1')).rejects.toEqual({ message: 'phone_not_verified' });
  });
});
