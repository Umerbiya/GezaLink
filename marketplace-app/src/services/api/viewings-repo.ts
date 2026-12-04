import type { ContractInputs, ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * Viewings (S5.3, spec `engagement.md` §3): every call is a contract-first endpoint (`packages/core-sdk/src/contracts/engagement.ts`). A seeker
 * proposes one to three times, the lister confirms one (or proposes others, which the seeker confirms), and either side may cancel; the
 * exact location and the lister's meeting note come back only once a viewing is confirmed (the server leaves them out before that). A failure
 * is the client's `{ message }` error with the bare code, shown through `viewingErrorMessage`.
 *
 * Replaces the v1 appointment screens.
 */

export type ViewingView = ContractOutputs['engagement.confirmViewing']['viewing'];
export type ViewingDetail = ContractOutputs['engagement.getViewing']['viewing'];
export type ViewingEvent = ViewingDetail['events'][number];
export type ViewingSlot = ViewingView['slots'][number];
export type ViewingBox = ContractInputs['engagement.listViewings']['box'];
export type ViewingFilter = NonNullable<ContractInputs['engagement.listViewings']['status']>;
export type RequestViewingInput = Omit<ContractInputs['engagement.requestViewing'], 'id'> & { listingId: string };

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const requestViewing = async (input: RequestViewingInput): Promise<{ viewing: ViewingView; conversation_id: string }> => {
  const { listingId, ...rest } = input;
  return unwrap(await apiClient.contract('engagement.requestViewing', { id: listingId, ...rest }));
};

export const fetchViewings = async (box: ViewingBox, status?: ViewingFilter): Promise<ViewingView[]> =>
  unwrap(await apiClient.contract('engagement.listViewings', { box, status, limit: 100 })).items;

export const fetchViewing = async (id: string): Promise<ViewingDetail> => unwrap(await apiClient.contract('engagement.getViewing', { id })).viewing;

export const confirmViewing = async (id: string, startsAt: string, meetingNote?: string): Promise<ViewingView> =>
  unwrap(await apiClient.contract('engagement.confirmViewing', { id, starts_at: startsAt, meeting_note: meetingNote?.trim() || null })).viewing;

export const declineViewing = async (id: string, reason?: string): Promise<ViewingView> =>
  unwrap(await apiClient.contract('engagement.declineViewing', { id, reason: reason?.trim() || null })).viewing;

export const rescheduleViewing = async (id: string, slots: ViewingSlot[], meetingNote?: string, note?: string): Promise<ViewingView> =>
  unwrap(await apiClient.contract('engagement.rescheduleViewing', { id, slots, meeting_note: meetingNote?.trim() || null, note: note?.trim() || null })).viewing;

export const cancelViewing = async (id: string, reason?: string): Promise<ViewingView> =>
  unwrap(await apiClient.contract('engagement.cancelViewing', { id, reason: reason?.trim() || null })).viewing;

export const completeViewing = async (id: string): Promise<ViewingView> => unwrap(await apiClient.contract('engagement.completeViewing', { id })).viewing;

export const markViewingNoShow = async (id: string): Promise<ViewingView> => unwrap(await apiClient.contract('engagement.markViewingNoShow', { id })).viewing;

/** The `.ics` text of a confirmed viewing. */
export const fetchViewingCalendar = async (id: string): Promise<{ filename: string; ics: string }> =>
  unwrap(await apiClient.contract('engagement.getViewingCalendar', { id }));
