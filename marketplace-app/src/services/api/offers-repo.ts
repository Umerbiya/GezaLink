import type { ContractInputs, ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * Offers (S5.2, spec `engagement.md` §2): every call is a contract-first endpoint (`packages/core-sdk/src/contracts/engagement.ts`). A seeker
 * makes an offer from a listing, the two sides counter each other up to a cap, and accepting puts the listing under offer and declines the
 * rivals on the server, in one transaction. A failure is the client's `{ message }` error with the bare code, shown through `offerErrorMessage`.
 *
 * Replaces the v1 offers repository (the `submit_offer` / `respond_offer` RPCs, which now answer 410 `gone_upgrade_required`).
 */

export type OfferView = ContractOutputs['engagement.acceptOffer']['offer'];
export type OfferDetail = ContractOutputs['engagement.getOffer']['offer'];
export type OfferEvent = OfferDetail['events'][number];
export type OfferBox = ContractInputs['engagement.listOffers']['box'];
export type OfferFilter = NonNullable<ContractInputs['engagement.listOffers']['status']>;
export type SubmitOfferInput = Omit<ContractInputs['engagement.submitOffer'], 'id'> & { listingId: string };

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const submitOffer = async (input: SubmitOfferInput): Promise<{ offer: OfferView; conversation_id: string }> => {
  const { listingId, ...rest } = input;
  return unwrap(await apiClient.contract('engagement.submitOffer', { id: listingId, ...rest }));
};

export const fetchOffers = async (box: OfferBox, status?: OfferFilter): Promise<OfferView[]> =>
  unwrap(await apiClient.contract('engagement.listOffers', { box, status, limit: 100 })).items;

export const fetchOffer = async (id: string): Promise<OfferDetail> => unwrap(await apiClient.contract('engagement.getOffer', { id })).offer;

export const counterOffer = async (id: string, amount: number, note?: string): Promise<OfferView> =>
  unwrap(await apiClient.contract('engagement.counterOffer', { id, amount, note: note?.trim() || null })).offer;

export const acceptOffer = async (id: string): Promise<{ offer: OfferView; declined_rivals: number }> =>
  unwrap(await apiClient.contract('engagement.acceptOffer', { id }));

export const declineOffer = async (id: string, reason?: string): Promise<OfferView> =>
  unwrap(await apiClient.contract('engagement.declineOffer', { id, reason: reason?.trim() || null })).offer;

export const withdrawOffer = async (id: string): Promise<OfferView> => unwrap(await apiClient.contract('engagement.withdrawOffer', { id })).offer;

export const rescindOffer = async (id: string, note?: string): Promise<OfferView> =>
  unwrap(await apiClient.contract('engagement.rescindOffer', { id, note: note?.trim() || null })).offer;
