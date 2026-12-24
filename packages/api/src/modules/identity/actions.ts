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
import { headers } from 'next/headers';

import { deleteAuthUser, findAuthUserByEmail, inviteAuthUser } from '@Gezalink/auth/admin';
import type { StaffRole } from '@Gezalink/core-sdk/roles';

import { auth } from '../../auth-server';
import { assertCan } from '../../core/permissions';
import { sendInviteEmail, portalOrigin } from '../../email';
import { appError, type ServerActionResult } from '../../errors';
import { requireRecentReauth } from '../../session-security';
import { runAsSessionActor } from '../../session-actor';
import { propagateAccess } from './access';
import { completeAccountDeletion, deleteMyAccount, isRecentSignIn } from './account-deletion';
import { assignStaffRole, checkStaffInvite, listStaff, type StaffInviteInput } from './staff';
import { getUserDetail, searchUsers, setUserStatus, type UserSearchInput } from './users-admin';
import { enforceRatelimit } from '../../ratelimit';
import { deleteStorageObjects, putStorageObject } from '../../storage';
import { becomeAgency, getMyAgency, isSlugAvailable, updateAgency, type AgencyFields } from './agency';
import { approveVerification, rejectVerification, revokeVerification } from './transitions';
import {
  getVerificationCounts,
  getVerificationDetail,
  listMyVerifications,
  listVerificationQueue,
  newEvidenceKey,
  submitVerification,
  unreferencedEvidence,
  type SubmitVerificationInput,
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
// dec-23 3.1: the lister's own verification on the web
// ---------------------------------------------------------------------------------------------

export async function listMyVerificationsAction() {
  return runAsSessionActor('listMyVerifications', (tx, actor) => listMyVerifications(tx, actor));
}

/**
 * One evidence file (`FormData`: `file`) to the PRIVATE bucket, from the server, so that bucket needs no browser access. One file
 * per call keeps each request under the Server Action body limit. The returned key goes into `submitVerificationAction`.
 */
export async function uploadEvidenceAction(formData: FormData): Promise<ServerActionResult<{ key: string }>> {
  const file = formData.get('file');
  if (!(file instanceof File)) return { data: null, error: appError('VALIDATION_ERROR', 'invalid_input') };
  const slot = await runAsSessionActor('uploadEvidence', async (_tx, actor) => ({
    actorId: actor.id,
    key: newEvidenceKey(actor, { content_type: file.type, size_bytes: file.size }),
  }));
  if (slot.error) return slot;
  try {
    await enforceRatelimit(`evidence-upload:${slot.data.actorId}`);
  } catch {
    return { data: null, error: appError('RATE_LIMITED', 'rate_limited') };
  }
  try {
    await putStorageObject(slot.data.key, Buffer.from(await file.arrayBuffer()), file.type);
  } catch {
    return { data: null, error: appError('INTERNAL', 'upload_failed') };
  }
  return { data: { key: slot.data.key }, error: null };
}

export async function submitVerificationAction(input: SubmitVerificationInput) {
  if (!Array.isArray(input?.evidence_keys) || input.evidence_keys.length > 3) {
    return { data: null, error: appError('VALIDATION_ERROR', 'invalid_input') };
  }
  const result = await runAsSessionActor('submitVerification', (tx, actor) => submitVerification(tx, actor, input));
  if (!result.error) {
    revalidatePath('/account/verification');
    revalidatePath('/dashboard');
    return result;
  }
  // The form uploads again on the next try, so what was just sent and no row holds is removed (best effort).
  const loose = await runAsSessionActor('discardEvidence', (tx, actor) => unreferencedEvidence(tx, actor, input.evidence_keys));
  if (loose.data?.length) await deleteStorageObjects(loose.data).catch(() => {});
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

// ---------------------------------------------------------------------------------------------
// S6.2: the users console and the staff console
// ---------------------------------------------------------------------------------------------

export async function searchUsersAction(input: UserSearchInput) {
  return runAsSessionActor('searchUsers', (tx, actor) => searchUsers(tx, actor, input));
}

export async function getUserDetailAction(id: string) {
  return runAsSessionActor('getUserDetail', (tx, actor) => getUserDetail(tx, actor, { id }));
}

/**
 * Suspend, reinstate or remove access. The door writes the status, the audit row and the person's notice in one transaction; this then
 * puts the change on the deny-list and the session stamps (`propagated` says whether that worked). Removing access asks for a recent
 * password confirmation first.
 */
export async function setUserStatusAction(input: { id: string; status: 'active' | 'suspended' | 'deleted'; reason?: string | null }) {
  if (input.status === 'deleted') {
    const reauth = await requireRecentReauth();
    if (reauth.error) return { data: null, error: reauth.error };
  }
  const result = await runAsSessionActor('setUserStatus', (tx, actor) => setUserStatus(tx, actor, input));
  if (result.error) return result;
  const { propagated } = await propagateAccess(input.id, { kind: 'status', status: result.data.status });
  revalidatePath('/admin/users');
  revalidatePath(`/admin/users/${input.id}`);
  return { data: { ...result.data, propagated }, error: null };
}

export async function listStaffAction() {
  return runAsSessionActor('listStaff', (tx, actor) => listStaff(tx, actor));
}

/**
 * Change a person's staff role, or revoke it (`role: 'user'`). A revocation goes on the deny-list at once, so the console closes on the
 * person's next request rather than when their session cache expires. Needs a recent password confirmation.
 */
export async function assignStaffRoleAction(input: { id: string; role: StaffRole | 'user' }) {
  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };
  const result = await runAsSessionActor('assignStaffRole', (tx, actor) => assignStaffRole(tx, actor, { id: input.id, role: input.role }));
  if (result.error) return result;
  const { propagated } = await propagateAccess(input.id, { kind: 'role', role: result.data.role, previous: result.data.previous_role });
  revalidatePath('/admin/staff');
  revalidatePath(`/admin/users/${input.id}`);
  return { data: { ...result.data, propagated }, error: null };
}

/**
 * Invite a person as staff. In order: ask the database whether the email or phone is taken (and the matrix whether the caller may), create
 * the sign-in account, create the profile with its role through the door (a failure here deletes the account again, so a retry starts clean),
 * and only then email the link to set a password. The first sign-in always goes through the emailed code (`two-factor-policy.ts`).
 * `email_sent: false` means the account exists but the email did not go; the person can use "Forgot password" on the sign-in page.
 */
export async function inviteStaffAction(input: StaffInviteInput) {
  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };

  const checked = await runAsSessionActor('checkStaffInvite', (tx, actor) => checkStaffInvite(tx, actor, input));
  if (checked.error) return checked;
  const clean = checked.data;

  // An auth user with this email and no profile is a leftover of a failed attempt we could not tell apart from a real account: refuse.
  if (await findAuthUserByEmail(clean.email)) return { data: null, error: appError('CONFLICT', 'email_in_use') };

  let created: Awaited<ReturnType<typeof inviteAuthUser>>;
  try {
    created = await inviteAuthUser({ email: clean.email, name: clean.full_name, origin: portalOrigin() });
  } catch (e) {
    console.error('[inviteStaff] could not create the sign-in account', e);
    return { data: null, error: appError('INTERNAL', 'invite_failed') };
  }

  const assigned = await runAsSessionActor('assignStaffRole', (tx, actor) =>
    assignStaffRole(tx, actor, { id: created.user.id, role: clean.role, full_name: clean.full_name, email: clean.email, phone: clean.phone }),
  );
  if (assigned.error) {
    await deleteAuthUser(created.user.id);
    return assigned;
  }

  let emailSent = true;
  try {
    await sendInviteEmail(clean.email, created.url, { fullName: clean.full_name, invitedByRole: 'admin' });
  } catch (e) {
    emailSent = false;
    console.error('[inviteStaff] the invitation email failed', e);
  }
  revalidatePath('/admin/staff');
  return { data: { id: created.user.id, role: assigned.data.role, email_sent: emailSent }, error: null };
}

// ---------------------------------------------------------------------------------------------
// R3.1: a member deletes their own account
// ---------------------------------------------------------------------------------------------

/** When the caller's session was minted (a sign-in), or `null`. */
async function currentSignInAt(): Promise<Date | null> {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    const at = (session?.session as { createdAt?: Date | string } | undefined)?.createdAt;
    const d = at ? new Date(at) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  } catch {
    return null;
  }
}

/**
 * Delete the signed-in member's own account (DEC-1: now, no grace period; not reversible). "A recent re-authentication" is either the sudo
 * window of `reauthenticate(password)` or a sign-in from the last five minutes, so a person with no password (Google, a phone code) is not
 * locked out of leaving. The database job is one transaction (`_delete_my_account`); after it commits the deny-list, the login and the images
 * are dealt with (`completeAccountDeletion`), and a failure there is left to the queued `account.purge_auth` job, never to the caller.
 *
 * The client signs out afterwards: the session is already gone server-side, so that is only the browser forgetting it.
 */
export async function deleteMyAccountAction(input: { reason?: string | null } = {}) {
  const sudo = await requireRecentReauth();
  const signedInAt = await currentSignInAt();
  const result = await runAsSessionActor('deleteMyAccount', (tx, actor) =>
    deleteMyAccount(tx, actor, { reason: input.reason ?? null }, { hasRecentReauth: async () => !sudo.error || isRecentSignIn(signedInAt) }),
  );
  if (result.error) {
    // the portal's own shape for "type your password again" (the dialog listens for it)
    if (result.error.message === 'reauth_required') return { data: null, error: appError('REAUTH_REQUIRED', 'reauth_required') };
    return result;
  }
  const done = await completeAccountDeletion(result.data);
  revalidatePath('/', 'layout');
  const { keys: _keys, ...summary } = result.data;
  void _keys;
  return { data: { ...summary, ...done }, error: null };
}
