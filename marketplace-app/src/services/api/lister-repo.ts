import type { ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/** The lister's public card for a listing (S6.4): the same read the web's lister card uses. `null` when there is no public page. */
export type ListingLister = NonNullable<ContractOutputs['identity.getListingLister']['lister']>;

export async function fetchListingLister(listingId: string): Promise<ListingLister | null> {
  const res = await apiClient.contract('identity.getListingLister', { id: listingId });
  if (res.error) throw res.error;
  return res.data.lister;
}
