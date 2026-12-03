import type { ContractInputs, ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * The lister's side of the v2 marketplace (S3.6): every call is a contract-first endpoint (`packages/core-sdk/src/contracts/listings.ts`),
 * typed end to end from the generated client. They replace the `owner_*` RPCs the old `owner-listings-repo` called (those stay
 * registered on the server for installed builds until the compatibility window ends).
 *
 * Every function throws the client's `{ message }` error, where `message` is the bare error code. Run it through
 * `listingErrorMessage` (`@/lib/listing-errors`) to show it.
 */

type Listing = ContractOutputs['listings.getMine'];
export type ListingDetail = Listing;
export type MyListingRow = ContractOutputs['listings.listMine']['items'][number];
export type MyListingsPage = ContractOutputs['listings.listMine'];
export type DoorResult = ContractOutputs['listings.submit'];
export type CheckReport = ContractOutputs['listings.previewChecks'];
export type SubmitPlan = ContractOutputs['listings.getSubmitPlan'];
export type ListingMedia = ContractOutputs['listings.listMedia'][number];
export type SaveDraftInput = ContractInputs['listings.saveDraft'];
export type ListingStatusValue = ListingDetail['status'];

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };

function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

// ── Reads ─────────────────────────────────────────────────────────────────────

export async function fetchMyListings(opts: { status?: ListingStatusValue; limit?: number; offset?: number } = {}): Promise<MyListingsPage> {
  return unwrap(await apiClient.contract('listings.listMine', { limit: opts.limit ?? 20, offset: opts.offset ?? 0, ...(opts.status ? { status: opts.status } : {}) }));
}

export async function fetchMyListing(id: string): Promise<ListingDetail> {
  return unwrap(await apiClient.contract('listings.getMine', { id }));
}

/** The newest recorded run of the six automated checks (empty when it has none yet). */
export async function fetchRecordedChecks(id: string): Promise<CheckReport> {
  return unwrap(await apiClient.contract('listings.getChecks', { id }));
}

/** A dry run of the checks on the listing as it stands (the review step). Nothing is stored. */
export async function previewChecks(id: string): Promise<CheckReport> {
  return unwrap(await apiClient.contract('listings.previewChecks', { id }));
}

// ── Writes: the wizard ────────────────────────────────────────────────────────

/**
 * The wizard's autosave: creates the draft (no `id`; needs purpose, type and sub-city) or fills in a draft or rejected one.
 * A live listing is saved with `updateListing`, which is the one that knows about review.
 */
export async function saveDraft(input: SaveDraftInput): Promise<ListingDetail> {
  return unwrap(await apiClient.contract('listings.saveDraft', input));
}

/** Edits a listing in any editable status. On a live one a material change waits for a moderator and the old version stays visible. */
export async function updateListing(id: string, changes: Omit<ContractInputs['listings.update'], 'id'>): Promise<ListingDetail> {
  return unwrap(await apiClient.contract('listings.update', { id, ...changes }));
}

// ── Writes: status doors ──────────────────────────────────────────────────────

/**
 * Submits (or resubmits). `durationDays` is read only when billing is on and no slot is in stock: the server then opens a posting-fee
 * order for that duration and the listing waits in `pending_payment` (`result.order` says what to pay, S4.4).
 */
export const submitListing = async (id: string, durationDays?: number | null): Promise<DoorResult> =>
  unwrap(await apiClient.contract('listings.submit', { id, ...(durationDays ? { duration_days: durationDays } : {}) }));
export const fetchSubmitPlan = async (id: string): Promise<SubmitPlan> => unwrap(await apiClient.contract('listings.getSubmitPlan', { id }));
export const cancelSubmission = async (id: string): Promise<DoorResult> => unwrap(await apiClient.contract('listings.cancelSubmission', { id }));
export const pauseListing = async (id: string): Promise<DoorResult> => unwrap(await apiClient.contract('listings.pause', { id }));
export const resumeListing = async (id: string): Promise<DoorResult> => unwrap(await apiClient.contract('listings.resume', { id }));
export const reopenListing = async (id: string): Promise<DoorResult> => unwrap(await apiClient.contract('listings.reopen', { id }));
export const renewListing = async (id: string, durationDays?: number | null): Promise<DoorResult> =>
  unwrap(await apiClient.contract('listings.renew', { id, ...(durationDays ? { duration_days: durationDays } : {}) }));
export const archiveListing = async (id: string): Promise<DoorResult> => unwrap(await apiClient.contract('listings.archive', { id }));
export const closeListing = async (id: string, outcome: 'rented' | 'sold'): Promise<DoorResult> =>
  unwrap(await apiClient.contract('listings.close', { id, outcome }));

// ── Media ─────────────────────────────────────────────────────────────────────

export const listListingMedia = async (id: string): Promise<ListingMedia[]> => unwrap(await apiClient.contract('listings.listMedia', { id }));

export const addListingMedia = async (id: string, storageKey: string, opts: { isPrimary?: boolean; sortOrder?: number } = {}): Promise<ListingMedia> =>
  unwrap(await apiClient.contract('listings.addMedia', {
    id,
    storage_url: storageKey,
    ...(opts.isPrimary !== undefined ? { is_primary: opts.isPrimary } : {}),
    ...(opts.sortOrder !== undefined ? { sort_order: opts.sortOrder } : {}),
  }));

export const setListingMediaOrder = async (id: string, orderedIds: string[]): Promise<ListingMedia[]> =>
  unwrap(await apiClient.contract('listings.setMediaOrder', { id, ids: orderedIds }));

export const setPrimaryListingMedia = async (id: string, mediaId: string): Promise<ListingMedia[]> =>
  unwrap(await apiClient.contract('listings.setPrimaryMedia', { id, media_id: mediaId }));

export const deleteListingMedia = async (id: string, mediaId: string): Promise<void> => {
  unwrap(await apiClient.contract('listings.deleteMedia', { id, media_id: mediaId }));
};
