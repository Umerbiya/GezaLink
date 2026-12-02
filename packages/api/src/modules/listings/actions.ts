'use server';

/**
 * `listings` — Server Action wrappers (S3.3: the moderation console of the portal).
 *
 * Each action runs the service as the signed-in staff member (`runAsSessionActor`: one `withUser` transaction, the actor from
 * `current_actor()`), and the service asks the matrix. The lister's own actions are REST contracts for now (S3.1), and S3.5's
 * web screens add theirs here. Moderator decisions have no REST endpoint on purpose: only the console takes them.
 *
 * Every function returns a `ServerActionResult`; a refusal is `FORBIDDEN` (matrix), `NOT_FOUND`, or `CONFLICT` with the bare
 * code in `message` (`invalid_status`, `reason_required`, `invalid_reason`).
 */

import { revalidatePath } from 'next/cache';

import { runAsSessionActor } from '../../session-actor';
import { recheckListing } from './checks';
import {
  getModerationCounts,
  getModerationDetail,
  listModerationQueue,
  reviewSpotCheck,
  type ModerationTab,
} from './moderation';
import { approveListing, rejectListing, removeListing } from './transitions';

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
