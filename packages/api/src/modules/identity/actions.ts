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

import { assertCan } from '../../core/permissions';
import { appError, type ServerActionResult } from '../../errors';
import { runAsSessionActor } from '../../session-actor';
import { putStorageObject } from '../../storage';
import { becomeAgency, getMyAgency, isSlugAvailable, updateAgency, type AgencyFields } from './agency';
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

// ---------------------------------------------------------------------------------------------
// S3.5: the agency account (the lister's own, from the portal's "Become an agency" flow)
// ---------------------------------------------------------------------------------------------

export async function getMyAgencyAction() {
  return runAsSessionActor('getMyAgency', (tx, actor) => getMyAgency(tx, actor));
}

export async function isSlugAvailableAction(slug: string) {
  return runAsSessionActor('isSlugAvailable', (tx, actor) => isSlugAvailable(tx, actor, { slug }));
}

export async function becomeAgencyAction(input: AgencyFields & { slug: string }) {
  const result = await runAsSessionActor('becomeAgency', (tx, actor) => becomeAgency(tx, actor, input));
  if (!result.error) {
    revalidatePath('/dashboard');
    revalidatePath('/become-agency');
  }
  return result;
}

export async function updateAgencyAction(input: AgencyFields) {
  const result = await runAsSessionActor('updateAgency', (tx, actor) => updateAgency(tx, actor, input));
  if (!result.error) {
    revalidatePath('/become-agency');
    revalidatePath(`/agencies/${result.data.slug}`);
  }
  return result;
}

const AGENCY_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const AGENCY_IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * Uploads the agency's logo or cover (`FormData`: `file`, `kind` = `logo` | `cover`) and returns the object key to put in the
 * form. The key is minted here under `agencies/<profile>/`, so the SQL door's prefix check is the second wall. The bytes go
 * outside any transaction (the pool holds one connection), after the matrix said the caller may manage an agency page.
 */
export async function uploadAgencyImageAction(formData: FormData): Promise<ServerActionResult<{ key: string }>> {
  const allowed = await runAsSessionActor('uploadAgencyImage', async (_tx, actor) => {
    assertCan(actor, 'agency.manage', { ownerId: actor.id });
    return actor.id;
  });
  if (allowed.error) return allowed;
  const file = formData.get('file');
  const kind = formData.get('kind') === 'cover' ? 'cover' : 'logo';
  if (!(file instanceof File) || file.size === 0) return { data: null, error: appError('VALIDATION_ERROR', 'invalid_input') };
  if (file.size > AGENCY_IMAGE_MAX_BYTES) return { data: null, error: appError('VALIDATION_ERROR', 'file_too_large') };
  const ext = AGENCY_IMAGE_EXT[file.type];
  if (!ext) return { data: null, error: appError('VALIDATION_ERROR', 'unsupported_format') };
  const key = `agencies/${allowed.data}/${kind}-${crypto.randomUUID()}.${ext}`;
  try {
    await putStorageObject(key, Buffer.from(await file.arrayBuffer()), file.type);
  } catch {
    return { data: null, error: appError('INTERNAL', 'upload_failed') };
  }
  return { data: { key }, error: null };
}
