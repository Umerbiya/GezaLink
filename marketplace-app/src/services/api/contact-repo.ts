import type { ContractInputs, ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * Contact reveal and lister analytics (S5.4, spec `engagement.md` §4 and §6): contract-first endpoints
 * (`packages/core-sdk/src/contracts/engagement.ts`). The lister's number is in no listing the app loads (`mobile_listings.owner_phone` is
 * NULL); `revealPhone` is the only way to it, and it needs a signed-in member with a verified phone. A failure is the client's `{ message }`
 * error with the bare code, shown through `chatErrorMessage`.
 */

export type RevealedPhone = ContractOutputs['engagement.revealPhone'];
export type ContactChannel = NonNullable<ContractInputs['engagement.revealPhone']['channel']>;
export type ListingStats = ContractOutputs['engagement.listMyListingStats'];
export type ListingStatsRow = ListingStats['items'][number];
export type ListingAnalytics = ContractOutputs['engagement.getListingAnalytics'];
export type ListingEventInput = ContractInputs['engagement.recordListingEvents']['events'][number];

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

/** Show the lister's contact. No channel: the server logs the lister's first enabled one. */
export const revealPhone = async (listingId: string, channel?: ContactChannel): Promise<RevealedPhone> =>
  unwrap(await apiClient.contract('engagement.revealPhone', { id: listingId, channel }));

/** Which channels a listing's lister offers (names only, readable by a guest). Empty: chat only. */
export const fetchListingContactChannels = async (listingId: string): Promise<ContactChannel[]> =>
  unwrap(await apiClient.contract('engagement.getListingContactChannels', { id: listingId })).channels;

export type ContactPreferences = ContractOutputs['engagement.getContactPreferences'];

export const fetchContactPreferences = async (): Promise<ContactPreferences> => unwrap(await apiClient.contract('engagement.getContactPreferences', {}));

export const saveContactPreferences = async (channels: ContactChannel[], telegramUsername: string | null): Promise<ContactPreferences> =>
  unwrap(await apiClient.contract('engagement.setContactPreferences', { channels, telegram_username: telegramUsername }));

export const fetchListingStats = async (): Promise<ListingStats> => unwrap(await apiClient.contract('engagement.listMyListingStats', {}));

export const fetchListingAnalytics = async (listingId: string, days: 30 | 90 = 30): Promise<ListingAnalytics> =>
  unwrap(await apiClient.contract('engagement.getListingAnalytics', { id: listingId, days }));

export const sendListingEvents = async (events: ListingEventInput[]): Promise<number> =>
  unwrap(await apiClient.contract('engagement.recordListingEvents', { events })).recorded;
