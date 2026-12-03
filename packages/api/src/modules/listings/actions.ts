'use server';

/**
 * `listings` — Server Action wrappers (S3.3: the moderation console of the portal).
 *
 * Each action runs the service as the signed-in staff member (`runAsSessionActor`: one `withUser` transaction, the actor from
 * `current_actor()`), and the service asks the matrix. The lister's own actions are REST contracts for now (S3.1), and S3.5's
 * web screens add theirs here (S3.5, below: the dashboard, the wizard and the doors a lister takes). Moderator decisions have no REST endpoint on purpose: only the console takes them.
 *
 * Every function returns a `ServerActionResult`; a refusal is `FORBIDDEN` (matrix), `NOT_FOUND`, or `CONFLICT` with the bare
 * code in `message` (`invalid_status`, `reason_required`, `invalid_reason`).
 */

import { revalidatePath } from 'next/cache';

import { assertCan } from '../../core/permissions';
import { appError, type ServerActionResult } from '../../errors';
import { isAllowedImageMimeType } from '../../sanitize';
import { runAsSessionActor } from '../../session-actor';
import { deleteStorageObjects, putStorageObject } from '../../storage';
import { previewChecks, recheckListing } from './checks';
import { getDashboardOverview } from './dashboard';
import { BULK_ACTIONS, BULK_LIMIT, type BulkAction, type BulkResult } from './rules';
import { addMedia, deleteMedia, listMedia, setMediaOrder, setPrimaryMedia } from './media';
import { getSubmitPlan } from './plan';
import { getListing, listMyListings, saveDraft, updateListing, type SaveDraftInput, type UpdateListingInput } from './service';
import {
  getModerationCounts,
  getModerationDetail,
  listModerationQueue,
  reviewSpotCheck,
  type ModerationTab,
} from './moderation';
import {
  approveListing,
  archiveListing,
  cancelSubmission,
  markClosed,
  pauseListing,
  rejectListing,
  removeListing,
  renewListing,
  reopenListing,
  resumeListing,
  submitListing,
} from './transitions';

const refresh = (id?: string) => {
  revalidatePath('/admin/moderation/listings');
  if (id) revalidatePath(`/admin/moderation/listings/${id}`);
};

export async function getModerationCountsAction() {
  return runAsSessionActor('getModerationCounts', (tx, actor) => getModerationCounts(tx, actor));
}

export async function listModerationQueueAction(input: { tab: ModerationTab; page?: number }) {
  return runAsSessionActor('listModerationQueue', (tx, actor) => listModerationQueue(tx, actor, input));
}

export async function getModerationDetailAction(id: string) {
  return runAsSessionActor('getModerationDetail', (tx, actor) => getModerationDetail(tx, actor, { id }));
}

export async function approveListingAction(id: string) {
  const result = await runAsSessionActor('approveListing', (tx, actor) => approveListing(tx, actor, { id }));
  if (!result.error) refresh(id);
  return result;
}

export async function rejectListingAction(input: { id: string; reason_code: string; note?: string | null }) {
  const result = await runAsSessionActor('rejectListing', (tx, actor) => rejectListing(tx, actor, input));
  if (!result.error) refresh(input.id);
  return result;
}

export async function removeListingAction(input: { id: string; reason: string }) {
  const result = await runAsSessionActor('removeListing', (tx, actor) => removeListing(tx, actor, input));
  if (!result.error) refresh(input.id);
  return result;
}

export async function recheckListingAction(id: string) {
  const result = await runAsSessionActor('recheckListing', (tx, actor) => recheckListing(tx, actor, { id }));
  if (!result.error) refresh(id);
  return result;
}

export async function reviewSpotCheckAction(input: {
  id: string;
  outcome: 'confirmed' | 'removed';
  reason?: string | null;
  note?: string | null;
}) {
  const result = await runAsSessionActor('reviewSpotCheck', (tx, actor) => reviewSpotCheck(tx, actor, input));
  if (!result.error) refresh(result.data.listing_id);
  return result;
}

// ---------------------------------------------------------------------------------------------
// S3.5: the lister's own screens (dashboard, wizard). Every one runs as the signed-in lister; the services ask the matrix and row
// security narrows every read to the caller's own listings.
// ---------------------------------------------------------------------------------------------

const refreshMine = (id?: string) => {
  revalidatePath('/dashboard');
  if (id) revalidatePath(`/dashboard/listings/${id}`);
};

export async function getDashboardOverviewAction() {
  return runAsSessionActor('getDashboardOverview', (tx, actor) => getDashboardOverview(tx, actor));
}

export async function listMyListingsAction(input: { status?: string; q?: string; limit?: number; offset?: number }) {
  return runAsSessionActor('listMyListings', (tx, actor) =>
    listMyListings(tx, actor, { status: input.status, q: input.q, limit: input.limit ?? 20, offset: input.offset ?? 0 }),
  );
}

/** One of the caller's listings with its photos: what the wizard opens on. */
export async function getMyListingAction(id: string) {
  return runAsSessionActor('getMyListing', async (tx, actor) => ({
    listing: await getListing(tx, actor, { id }),
    media: await listMedia(tx, actor, { listing_id: id }),
  }));
}

export async function saveDraftAction(input: SaveDraftInput) {
  return runAsSessionActor('saveDraft', (tx, actor) => saveDraft(tx, actor, input));
}

export async function updateListingAction(input: UpdateListingInput) {
  const result = await runAsSessionActor('updateListing', (tx, actor) => updateListing(tx, actor, input));
  if (!result.error) refreshMine(input.id);
  return result;
}

/** The six automated checks on the listing as it stands, stored nowhere: the review step of the wizard. */
export async function previewChecksAction(id: string) {
  return runAsSessionActor('previewChecks', (tx, actor) => previewChecks(tx, actor, { id }));
}

/** What step 7 shows: a slot, the free window, a price per duration, or the order already waiting (S4.4). Spends nothing. */
export async function getSubmitPlanAction(id: string) {
  return runAsSessionActor('getSubmitPlan', (tx, actor) => getSubmitPlan(tx, actor, { id }));
}

/** `durationDays` is the posting-fee duration the lister picked; it is only read when billing is on and no slot is in stock. */
export async function submitListingAction(id: string, durationDays?: number | null) {
  const result = await runAsSessionActor('submitListing', (tx, actor) => submitListing(tx, actor, { id, duration_days: durationDays ?? null }));
  if (!result.error) refreshMine(id);
  return result;
}

export async function cancelSubmissionAction(id: string) {
  const result = await runAsSessionActor('cancelSubmission', (tx, actor) => cancelSubmission(tx, actor, { id }));
  if (!result.error) refreshMine(id);
  return result;
}

export async function pauseListingAction(id: string) {
  const result = await runAsSessionActor('pauseListing', (tx, actor) => pauseListing(tx, actor, { id }));
  if (!result.error) refreshMine(id);
  return result;
}

export async function resumeListingAction(id: string) {
  const result = await runAsSessionActor('resumeListing', (tx, actor) => resumeListing(tx, actor, { id }));
  if (!result.error) refreshMine(id);
  return result;
}

export async function markClosedAction(input: { id: string; outcome: 'rented' | 'sold' }) {
  const result = await runAsSessionActor('markClosed', (tx, actor) => markClosed(tx, actor, input));
  if (!result.error) refreshMine(input.id);
  return result;
}

export async function reopenListingAction(id: string) {
  const result = await runAsSessionActor('reopenListing', (tx, actor) => reopenListing(tx, actor, { id }));
  if (!result.error) refreshMine(id);
  return result;
}

export async function renewListingAction(id: string, durationDays?: number | null) {
  const result = await runAsSessionActor('renewListing', (tx, actor) => renewListing(tx, actor, { id, duration_days: durationDays ?? null }));
  if (!result.error) refreshMine(id);
  return result;
}

export async function archiveListingAction(id: string) {
  const result = await runAsSessionActor('archiveListing', (tx, actor) => archiveListing(tx, actor, { id }));
  if (!result.error) refreshMine(id);
  return result;
}

/**
 * One door for many listings. Each listing is its own transaction, so one in the wrong state (`invalid_status`) never stops the
 * others, and the answer says which went through.
 */
export async function bulkListingAction(input: { ids: string[]; action: BulkAction }): Promise<ServerActionResult<BulkResult[]>> {
  const ids = [...new Set(input.ids)];
  if (ids.length === 0 || ids.length > BULK_LIMIT || !(BULK_ACTIONS as readonly string[]).includes(input.action)) {
    return { data: null, error: appError('VALIDATION_ERROR', 'invalid_input') };
  }
  const door = {
    pause: pauseListing,
    resume: resumeListing,
    renew: renewListing,
    archive: archiveListing,
  }[input.action];
  const out: BulkResult[] = [];
  for (const id of ids) {
    const r = await runAsSessionActor(`bulk.${input.action}`, (tx, actor) => door(tx, actor, { id }));
    if (r.error?.code === 'UNAUTHENTICATED') return { data: null, error: r.error };
    out.push({ id, ok: !r.error, code: r.error ? r.error.message : null });
  }
  revalidatePath('/dashboard');
  return { data: out, error: null };
}

// ----- photos ---------------------------------------------------------------------------------

const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
const PHOTO_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * Uploads one photo (`FormData`: `listing_id`, `file`) and attaches it. The listing is checked first (the lister's own, in an
 * editable status), the bytes go to R2 outside any transaction under `listings/<id>/`, and the row is recorded after; if the
 * row is refused the object is removed again.
 */
export async function uploadListingPhotoAction(formData: FormData) {
  const listingId = String(formData.get('listing_id') ?? '');
  const file = formData.get('file');
  if (!/^[0-9a-f-]{36}$/i.test(listingId) || !(file instanceof File) || file.size === 0) {
    return { data: null, error: appError('VALIDATION_ERROR', 'invalid_input') } as ServerActionResult<never>;
  }
  if (file.size > PHOTO_MAX_BYTES) return { data: null, error: appError('VALIDATION_ERROR', 'file_too_large') } as ServerActionResult<never>;
  const ext = PHOTO_EXT[file.type];
  if (!ext || !isAllowedImageMimeType(file.type)) {
    return { data: null, error: appError('VALIDATION_ERROR', 'unsupported_format') } as ServerActionResult<never>;
  }

  const gate = await runAsSessionActor('uploadListingPhoto.check', async (tx, actor) => {
    const detail = await getListing(tx, actor, { id: listingId });
    assertCan(actor, 'listing.update', { listingOwnerId: detail.owner_id });
    return true;
  });
  if (gate.error) return gate as ServerActionResult<never>;

  const key = `listings/${listingId}/${crypto.randomUUID()}.${ext}`;
  try {
    await putStorageObject(key, Buffer.from(await file.arrayBuffer()), file.type);
  } catch {
    return { data: null, error: appError('INTERNAL', 'upload_failed') } as ServerActionResult<never>;
  }
  const added = await runAsSessionActor('uploadListingPhoto', (tx, actor) => addMedia(tx, actor, { listing_id: listingId, storage_url: key }));
  if (added.error) await deleteStorageObjects([key]).catch(() => {});
  else refreshMine(listingId);
  return added;
}

export async function deleteListingMediaAction(input: { listing_id: string; media_id: string }) {
  // The object itself is reaped by the `media-reconcile` cron once no row refers to it.
  return runAsSessionActor('deleteListingMedia', (tx, actor) => deleteMedia(tx, actor, input));
}

export async function setListingMediaOrderAction(input: { listing_id: string; ids: string[] }) {
  return runAsSessionActor('setListingMediaOrder', (tx, actor) => setMediaOrder(tx, actor, input));
}

export async function setListingPrimaryMediaAction(input: { listing_id: string; media_id: string }) {
  return runAsSessionActor('setListingPrimaryMedia', (tx, actor) => setPrimaryMedia(tx, actor, input));
}
