'use server';
/**
 * Server Actions for requirement operations (implementation plan Stage 2,
 * Phase 2.4). The portal's entry point into `domain/requirements.ts`.
 *
 * Same shape as `actions/customers.ts` and `actions/inquiries.ts`, in the same
 * order every time (stage-2.md §2.1 architecture rule 1):
 *
 *   1. resolve the actor             `resolveActor()`
 *   2. refuse blocked staff          `assertActiveAssignment()`
 *   3. ask the one matrix            `couldAct()`, then `can()` in the domain fn
 *   4. call the domain function
 *   5. revalidate
 *   6. return `ServerActionResult<T>`
 *
 * Steps 1–4 are visible in each body rather than hidden in a wrapper, because
 * `__tests__/actions-permissions.test.ts` scans this folder and fails any
 * exported action whose own source never reaches the matrix.
 *
 * **`couldAct` here, `can` in the domain function.** Every row these actions
 * touch is **status-qualified** — intake while `new`/`qualifying`, the owning
 * advisor while `active`/`paused` — so the decision needs a scope carrying
 * `requirementStatus`, which only exists once the domain function has loaded
 * the row inside its write transaction. `can()` with an empty `ResourceScope`
 * is fail-closed and would deny every role the cells were written for; that is
 * the exact defect Phase 2.3 hit twice (`runbook.md` §Phase 2.3).
 */

import { revalidatePath } from 'next/cache';
import type { RequirementCloseReason } from '@Gezalink/database';

import { type ServerActionResult } from '../errors';
import { assertActiveAssignment } from '../session-security';
import { couldAct, resolveActor } from '../domain';
import { domainFailure } from '../domain/errors';
import {
  listAssignmentCandidates as listAssignmentCandidatesDomain,
  type CandidateAdvisor,
} from '../domain/assignment';
import {
  cancelRequirement as cancelRequirementDomain,
  getRequirementDetail as getRequirementDetailDomain,
  createRequirement as createRequirementDomain,
  mergeRequirements as mergeRequirementsDomain,
  moveListingToRequirement as moveListingToRequirementDomain,
  pauseRequirement as pauseRequirementDomain,
  resumeRequirement as resumeRequirementDomain,
  qualifyRequirement as qualifyRequirementDomain,
  startQualifying as startQualifyingDomain,
  updateRequirementCriteria as updateRequirementCriteriaDomain,
  type CreateRequirementResult,
  type MergeRequirementsResult,
  type MoveListingResult,
  type QualifyRequirementInput,
  type QualifyRequirementResult,
  type RequirementCriteriaInput,
  type RequirementDetail,
  type UpdateRequirementCriteriaResult,
} from '../domain/requirements';

/** Pages a requirement write can change. */
function revalidateRequirement(requirementId: string, customerId?: string | null): void {
  revalidatePath('/admin/intake');
  revalidatePath('/admin/requirements');
  revalidatePath(`/admin/requirements/${requirementId}`);
  if (customerId) revalidatePath(`/admin/customers/${customerId}`);
}

export async function getRequirementDetail(requirementId: string): Promise<ServerActionResult<RequirementDetail>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  // Pre-flight only: the decision needs the row's city / advisor / status, which
  // the domain function loads and then asks `can()` about.
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getRequirementDetail');
  try {
    return { data: await getRequirementDetailDomain(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getRequirementDetail');
  }
}

/**
 * The advisor picker for the actor who is qualifying (intake), not reassigning —
 * `getCandidateAdvisors` is gated on `requirement.reassign`, which intake only
 * holds once the current advisor is blocked or revoked. See
 * `domain/assignment.ts#listAssignmentCandidates`.
 */
export async function getAssignmentCandidates(
  requirementId: string,
): Promise<ServerActionResult<{ candidates: CandidateAdvisor[]; suggestedAdvisorId: string | null }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.assign')) return domainFailure(new Error('forbidden'), 'getAssignmentCandidates');
  try {
    return { data: await listAssignmentCandidatesDomain(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getAssignmentCandidates');
  }
}

export async function createRequirement(
  customerId: string,
  criteria: RequirementCriteriaInput,
): Promise<ServerActionResult<CreateRequirementResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.create')) {
    return domainFailure(new Error('forbidden'), 'createRequirement');
  }
  try {
    const data = await createRequirementDomain(customerId, criteria, actor);
    revalidateRequirement(data.requirementId, customerId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'createRequirement');
  }
}

export async function updateRequirementCriteria(
  requirementId: string,
  patch: RequirementCriteriaInput,
  note?: string | null,
): Promise<ServerActionResult<UpdateRequirementCriteriaResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.update_criteria')) {
    return domainFailure(new Error('forbidden'), 'updateRequirementCriteria');
  }
  try {
    const data = await updateRequirementCriteriaDomain(requirementId, patch, actor, { note });
    revalidateRequirement(requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'updateRequirementCriteria');
  }
}

export async function startQualifying(requirementId: string): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.qualify')) {
    return domainFailure(new Error('forbidden'), 'startQualifying');
  }
  try {
    const data = await startQualifyingDomain(requirementId, actor);
    revalidateRequirement(requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'startQualifying');
  }
}

/**
 * Qualify and hand over. Note that this is the one action whose domain function
 * commits **twice** (see `domain/requirements.ts`): a `no_advisor_available`
 * failure has already persisted the qualification, which is deliberate — the
 * requirement is then visible in the inbox as "qualified, waiting for an
 * advisor" rather than silently rolled back to looking untouched. The page is
 * revalidated on the failure path too, for exactly that reason.
 */
export async function qualifyRequirement(
  requirementId: string,
  input: QualifyRequirementInput,
): Promise<ServerActionResult<QualifyRequirementResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.qualify')) {
    return domainFailure(new Error('forbidden'), 'qualifyRequirement');
  }
  if (input.advisorId && !couldAct(actor, 'requirement.assign')) {
    return domainFailure(new Error('forbidden'), 'qualifyRequirement');
  }
  try {
    const data = await qualifyRequirementDomain(requirementId, input, actor);
    revalidateRequirement(requirementId);
    return { data, error: null };
  } catch (e) {
    revalidateRequirement(requirementId);
    return domainFailure(e, 'qualifyRequirement');
  }
}

export async function cancelRequirement(
  requirementId: string,
  reason: RequirementCloseReason,
  note?: string | null,
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.cancel')) {
    return domainFailure(new Error('forbidden'), 'cancelRequirement');
  }
  try {
    const data = await cancelRequirementDomain(requirementId, reason, note, actor);
    revalidateRequirement(requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'cancelRequirement');
  }
}

export async function mergeRequirements(
  sourceId: string,
  targetId: string,
  note?: string | null,
): Promise<ServerActionResult<MergeRequirementsResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.merge')) {
    return domainFailure(new Error('forbidden'), 'mergeRequirements');
  }
  try {
    const data = await mergeRequirementsDomain(sourceId, targetId, actor, { note });
    revalidateRequirement(targetId);
    revalidateRequirement(sourceId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'mergeRequirements');
  }
}

export async function moveListingToRequirement(
  requirementListingId: string,
  targetRequirementId: string,
): Promise<ServerActionResult<MoveListingResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.move_listing')) {
    return domainFailure(new Error('forbidden'), 'moveListingToRequirement');
  }
  try {
    const data = await moveListingToRequirementDomain(requirementListingId, targetRequirementId, actor);
    revalidateRequirement(data.targetRequirementId);
    revalidateRequirement(data.sourceRequirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'moveListingToRequirement');
  }
}

export async function pauseRequirement(requirementId: string): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.pause')) return domainFailure(new Error('forbidden'), 'pauseRequirement');
  try {
    const data = await pauseRequirementDomain(requirementId, actor);
    revalidateRequirement(requirementId);
    revalidatePath('/admin/advisor');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'pauseRequirement');
  }
}

export async function resumeRequirement(requirementId: string): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.resume')) return domainFailure(new Error('forbidden'), 'resumeRequirement');
  try {
    const data = await resumeRequirementDomain(requirementId, actor);
    revalidateRequirement(requirementId);
    revalidatePath('/admin/advisor');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'resumeRequirement');
  }
}
