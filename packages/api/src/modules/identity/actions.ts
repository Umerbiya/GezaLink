'use server';

/**
 * `identity` — Server Action wrappers (S3.4: the verification queue of the portal's admin console).
 *
 * Each action runs the service as the signed-in staff member (`runAsSessionActor`: one `withUser` transaction, the actor from
 * `current_actor()`), and the service asks the matrix. The lister's own actions are REST contracts (`identity.*`, used by the
 * mobile app), and S3.5's web screens add theirs here. The moderator doors have no REST endpoint on purpose: only the console
 * takes them.
 *
 * Every function returns a `ServerActionResult`; a refusal is `FORBIDDEN` (matrix), `NOT_FOUND`, or `CONFLICT` with the bare
 * code in `message` (`invalid_status`, `evidence_missing`, `invalid_reason`, `note_required`).
 */

import { revalidatePath } from 'next/cache';

import { runAsSessionActor } from '../../session-actor';
import { approveVerification, rejectVerification, revokeVerification } from './transitions';
import {
  getVerificationCounts,
  getVerificationDetail,
  listVerificationQueue,
  type VerificationTab,
} from './verification';
import type { SubmittableKind } from './rules';

const refresh = (id?: string) => {
  revalidatePath('/admin/verifications');
  if (id) revalidatePath(`/admin/verifications/${id}`);
};

export async function getVerificationCountsAction() {
  return runAsSessionActor('getVerificationCounts', (tx, actor) => getVerificationCounts(tx, actor));
}

export async function listVerificationQueueAction(input: { tab: VerificationTab; kind?: SubmittableKind | null; page?: number }) {
  return runAsSessionActor('listVerificationQueue', (tx, actor) => listVerificationQueue(tx, actor, input));
}

export async function getVerificationDetailAction(id: string) {
  return runAsSessionActor('getVerificationDetail', (tx, actor) => getVerificationDetail(tx, actor, { id }));
}

export async function approveVerificationAction(input: { id: string; expires_on?: string | null; note?: string | null }) {
  const result = await runAsSessionActor('approveVerification', (tx, actor) => approveVerification(tx, actor, input));
  if (!result.error) refresh(input.id);
  return result;
}

export async function rejectVerificationAction(input: { id: string; reason_code: string; note?: string | null }) {
  const result = await runAsSessionActor('rejectVerification', (tx, actor) => rejectVerification(tx, actor, input));
  if (!result.error) refresh(input.id);
  return result;
}

export async function revokeVerificationAction(input: { id: string; reason_code: string; note?: string | null }) {
  const result = await runAsSessionActor('revokeVerification', (tx, actor) => revokeVerification(tx, actor, input));
  if (!result.error) refresh(input.id);
  return result;
}
