'use server';
/**
 * Server Actions for the advisor's operations (implementation plan Stage 2,
 * Phase 2.5): reassignment, the shortlist, activities, follow-ups, listing
 * availability and the advisor's own work queues.
 *
 * Same six steps, in the same order, as `actions/requirements.ts` (stage-2.md
 * §2.1 architecture rule 1): resolve the actor; refuse blocked staff on a
 * **write**; ask the matrix (`couldAct` here, `can` against the real row inside
 * the domain function); call the domain function; revalidate; return
 * `ServerActionResult<T>`.
 *
 * Reads skip `assertActiveAssignment()` for the reason `actions/intake.ts`
 * gives: `blocked` means "no new work, existing work continues", and the matrix
 * already keeps reads for a blocked actor while refusing every write.
 *
 * Domain types are imported, not re-exported: a `'use server'` module may export
 * only async functions.
 */

import { revalidatePath } from 'next/cache';

import { type ServerActionResult } from '../errors';
import { assertActiveAssignment } from '../session-security';
import { couldAct, resolveActor } from '../domain';
import { domainFailure } from '../domain/errors';
import {
  getAdvisorHistory as getAdvisorHistoryDomain,
  listCandidateAdvisors as listCandidateAdvisorsDomain,
  listRequirementsNeedingReassignment as listNeedingReassignmentDomain,
  reassignRequirement as reassignRequirementDomain,
  type AdvisorHistoryEntry,
  type CandidateAdvisor,
  type NeedsReassignmentRow,
  type ReassignRequirementResult,
} from '../domain/assignment';
import {
  getMatchingListings as getMatchingListingsDomain,
  getShortlist as getShortlistDomain,
  setShortlistStatus as setShortlistStatusDomain,
  suggestListing as suggestListingDomain,
  type MatchingListing,
  type SettableShortlistStatus,
  type ShortlistRow,
} from '../domain/shortlist';
import {
  getActivityTimeline as getActivityTimelineDomain,
  logActivity as logActivityDomain,
  nudgePropertySide as nudgePropertySideDomain,
  type ActivityRow,
  type ActivityTimelineFilters,
  type ActivityTimelineScope,
  type LogActivityInput,
  type NudgeResult,
} from '../domain/activities';
import {
  cancelFollowUp as cancelFollowUpDomain,
  completeFollowUp as completeFollowUpDomain,
  getFollowUpQueue as getFollowUpQueueDomain,
  getRequirementFollowUps as getRequirementFollowUpsDomain,
  markFollowUpMissed as markFollowUpMissedDomain,
  rescheduleFollowUp as rescheduleFollowUpDomain,
  scheduleFollowUp as scheduleFollowUpDomain,
  type FollowUpBucket,
  type FollowUpRow,
  type ScheduleFollowUpInput,
} from '../domain/follow-ups';
import {
  confirmListingAvailable as confirmListingAvailableDomain,
  logListerCall as logListerCallDomain,
  reportListingUnavailable as reportListingUnavailableDomain,
  type ConfirmAvailabilityResult,
  type LogListerCallResult,
  type ReportUnavailableInput,
  type ReportUnavailableResult,
  type UnavailableReason,
} from '../domain/listing-availability';
import {
  getAdvisorDashboard as getAdvisorDashboardDomain,
  getMyRequirements as getMyRequirementsDomain,
  type AdvisorDashboard,
  type MyRequirementRow,
  type MyRequirementsFilters,
} from '../domain/advisor-queues';
import { getAdvisorReport as getAdvisorReportDomain, type AdvisorReport } from '../domain/advisor-report';

/** Pages an advisor-side write can change (Stage 3.3 / 3.4 replace the legacy ones). */
function revalidateRequirement(requirementId?: string | null): void {
  revalidatePath('/admin/advisor');
  if (requirementId) revalidatePath(`/admin/requirements/${requirementId}`);
}

// ---------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------

export async function reassignRequirement(
  requirementId: string,
  toAdvisorId: string,
  note: string | null | undefined,
  expectedCurrentAdvisorId?: string | null,
): Promise<ServerActionResult<ReassignRequirementResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.reassign')) return domainFailure(new Error('forbidden'), 'reassignRequirement');
  try {
    const data = await reassignRequirementDomain(requirementId, toAdvisorId, note, actor, {
      expectedCurrent: expectedCurrentAdvisorId,
    });
    revalidateRequirement(requirementId);
    revalidatePath('/admin/intake');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'reassignRequirement');
  }
}

export async function getCandidateAdvisors(requirementId: string): Promise<ServerActionResult<CandidateAdvisor[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.reassign')) return domainFailure(new Error('forbidden'), 'getCandidateAdvisors');
  try {
    return { data: await listCandidateAdvisorsDomain(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getCandidateAdvisors');
  }
}

export async function getRequirementAdvisorHistory(
  requirementId: string,
): Promise<ServerActionResult<AdvisorHistoryEntry[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getRequirementAdvisorHistory');
  try {
    return { data: await getAdvisorHistoryDomain(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getRequirementAdvisorHistory');
  }
}

export async function getRequirementsNeedingReassignment(
  limit?: number,
): Promise<ServerActionResult<NeedsReassignmentRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.reassign')) {
    return domainFailure(new Error('forbidden'), 'getRequirementsNeedingReassignment');
  }
  try {
    return { data: await listNeedingReassignmentDomain(actor, { limit }), error: null };
  } catch (e) {
    return domainFailure(e, 'getRequirementsNeedingReassignment');
  }
}

// ---------------------------------------------------------------------------
// Shortlist
// ---------------------------------------------------------------------------

export async function getMatchingListings(requirementId: string): Promise<ServerActionResult<MatchingListing[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getMatchingListings');
  try {
    return { data: await getMatchingListingsDomain(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getMatchingListings');
  }
}

export async function getShortlist(
  requirementId: string,
): Promise<ServerActionResult<Awaited<ReturnType<typeof getShortlistDomain>>>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getShortlist');
  try {
    return { data: await getShortlistDomain(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getShortlist');
  }
}

export async function suggestListing(
  requirementId: string,
  listingId: string,
  note?: string | null,
): Promise<ServerActionResult<ShortlistRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'shortlist.write')) return domainFailure(new Error('forbidden'), 'suggestListing');
  try {
    const data = await suggestListingDomain(requirementId, listingId, note, actor);
    revalidateRequirement(requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'suggestListing');
  }
}

export async function setShortlistStatus(
  requirementListingId: string,
  status: SettableShortlistStatus,
  note?: string | null,
): Promise<ServerActionResult<ShortlistRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'shortlist.write')) return domainFailure(new Error('forbidden'), 'setShortlistStatus');
  try {
    const data = await setShortlistStatusDomain(requirementListingId, status, note, actor);
    revalidateRequirement(data.requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'setShortlistStatus');
  }
}

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

export async function logActivity(input: LogActivityInput): Promise<ServerActionResult<ActivityRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'activity.log')) return domainFailure(new Error('forbidden'), 'logActivity');
  try {
    const data = await logActivityDomain(input, actor);
    revalidateRequirement(data.requirementId);
    if (data.customerId) revalidatePath(`/admin/customers/${data.customerId}`);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'logActivity');
  }
}

export async function getActivityTimeline(
  scope: ActivityTimelineScope,
  filters?: ActivityTimelineFilters,
): Promise<ServerActionResult<ActivityRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  // `self` is the actor's own rows and needs no resource; the rest are
  // authorized against the real row inside the domain function.
  if (scope.kind !== 'self' && !couldAct(actor, 'requirement.read') && !couldAct(actor, 'customer.read')) {
    return domainFailure(new Error('forbidden'), 'getActivityTimeline');
  }
  try {
    return { data: await getActivityTimelineDomain(scope, actor, filters ?? {}), error: null };
  } catch (e) {
    return domainFailure(e, 'getActivityTimeline');
  }
}

/** Nudge the property side of an offer — replaces `recordAdvisorAction('owner_nudged')`. */
export async function nudgePropertySide(offerId: string, note?: string | null): Promise<ServerActionResult<NudgeResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.nudge')) return domainFailure(new Error('forbidden'), 'nudgePropertySide');
  try {
    const data = await nudgePropertySideDomain(offerId, actor, { note });
    revalidatePath('/admin/advisor');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'nudgePropertySide');
  }
}

// ---------------------------------------------------------------------------
// Follow-ups
// ---------------------------------------------------------------------------

export async function scheduleFollowUp(input: ScheduleFollowUpInput): Promise<ServerActionResult<FollowUpRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'follow_up.schedule')) return domainFailure(new Error('forbidden'), 'scheduleFollowUp');
  try {
    const data = await scheduleFollowUpDomain(input, actor);
    revalidateRequirement(data.requirementId);
    revalidatePath('/admin/intake');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'scheduleFollowUp');
  }
}

export async function completeFollowUp(id: string, note?: string | null): Promise<ServerActionResult<FollowUpRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'follow_up.complete')) return domainFailure(new Error('forbidden'), 'completeFollowUp');
  try {
    const data = await completeFollowUpDomain(id, note, actor);
    revalidateRequirement(data.requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'completeFollowUp');
  }
}

export async function rescheduleFollowUp(
  id: string,
  dueAt: string,
  note?: string | null,
): Promise<ServerActionResult<FollowUpRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'follow_up.complete')) return domainFailure(new Error('forbidden'), 'rescheduleFollowUp');
  try {
    const data = await rescheduleFollowUpDomain(id, dueAt, note, actor);
    revalidateRequirement(data.requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'rescheduleFollowUp');
  }
}

export async function markFollowUpMissed(id: string, note: string): Promise<ServerActionResult<FollowUpRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'follow_up.complete')) return domainFailure(new Error('forbidden'), 'markFollowUpMissed');
  try {
    const data = await markFollowUpMissedDomain(id, note, actor);
    revalidateRequirement(data.requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'markFollowUpMissed');
  }
}

export async function cancelFollowUp(id: string, note?: string | null): Promise<ServerActionResult<FollowUpRow>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'follow_up.complete')) return domainFailure(new Error('forbidden'), 'cancelFollowUp');
  try {
    const data = await cancelFollowUpDomain(id, note, actor);
    revalidateRequirement(data.requirementId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'cancelFollowUp');
  }
}

export async function getFollowUpQueue(
  bucket: FollowUpBucket,
  assigneeId?: string,
): Promise<ServerActionResult<FollowUpRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'follow_up.complete')) return domainFailure(new Error('forbidden'), 'getFollowUpQueue');
  try {
    return { data: await getFollowUpQueueDomain(actor, bucket, { assigneeId }), error: null };
  } catch (e) {
    return domainFailure(e, 'getFollowUpQueue');
  }
}

/** One requirement's follow-ups, whoever holds them — the workspace's Follow-ups tab. */
export async function getRequirementFollowUps(requirementId: string): Promise<ServerActionResult<FollowUpRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getRequirementFollowUps');
  try {
    return { data: await getRequirementFollowUpsDomain(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getRequirementFollowUps');
  }
}

// ---------------------------------------------------------------------------
// Listing availability
// ---------------------------------------------------------------------------

export async function confirmListingAvailable(
  listingId: string,
  requirementId?: string | null,
  note?: string | null,
): Promise<ServerActionResult<ConfirmAvailabilityResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'lister_task.resolve')) return domainFailure(new Error('forbidden'), 'confirmListingAvailable');
  try {
    const data = await confirmListingAvailableDomain(listingId, actor, { requirementId, note });
    revalidateRequirement(requirementId);
    revalidatePath('/admin/lister-verification');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'confirmListingAvailable');
  }
}

export async function reportListingUnavailable(
  listingId: string,
  reason: UnavailableReason,
  input?: ReportUnavailableInput,
): Promise<ServerActionResult<ReportUnavailableResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'lister_task.resolve')) return domainFailure(new Error('forbidden'), 'reportListingUnavailable');
  try {
    const data = await reportListingUnavailableDomain(listingId, reason, actor, input ?? {});
    revalidateRequirement(input?.requirementId);
    revalidatePath('/admin/lister-verification');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'reportListingUnavailable');
  }
}

export async function logListerCall(
  listingId: string,
  requirementId: string | null | undefined,
  disposition: unknown,
  note?: string | null,
): Promise<ServerActionResult<LogListerCallResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'lister_task.resolve')) return domainFailure(new Error('forbidden'), 'logListerCall');
  try {
    const data = await logListerCallDomain(listingId, requirementId, disposition, note, actor);
    revalidateRequirement(requirementId);
    if (data.taskId) revalidatePath('/admin/lister-verification');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'logListerCall');
  }
}

// ---------------------------------------------------------------------------
// The advisor's own queues
// ---------------------------------------------------------------------------

export async function getAdvisorDashboard(): Promise<ServerActionResult<AdvisorDashboard>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getAdvisorDashboard');
  try {
    return { data: await getAdvisorDashboardDomain(actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getAdvisorDashboard');
  }
}

export async function getMyRequirements(
  filters?: MyRequirementsFilters,
): Promise<ServerActionResult<MyRequirementRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getMyRequirements');
  try {
    return { data: await getMyRequirementsDomain(actor, filters ?? {}), error: null };
  } catch (e) {
    return domainFailure(e, 'getMyRequirements');
  }
}

/** The advisor's own scorecard — requirements, showings, offers, deals, follow-ups. */
export async function getAdvisorReport(): Promise<ServerActionResult<AdvisorReport>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getAdvisorReport');
  try {
    return { data: await getAdvisorReportDomain(actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getAdvisorReport');
  }
}
