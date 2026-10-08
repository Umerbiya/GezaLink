'use server';
/**
 * Server Actions for management oversight and the two workflow reports
 * (implementation plan Stage 3, Phase 3.6).
 *
 * Same steps, same order as `actions/advisor.ts`: resolve the actor; refuse
 * blocked staff on a **write**; ask the matrix with `couldAct`; call the domain
 * function (which re-asks it against the real rows); revalidate; return a
 * `ServerActionResult`. Reads skip `assertActiveAssignment()` — `blocked` keeps
 * its reads.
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
  bulkReassignRequirements as bulkReassignDomain,
  getAdvisorLiveRequirements as getAdvisorLiveDomain,
  getRequirementsForListing as getRequirementsForListingDomain,
  listRequirementsOversight as listOversightDomain,
  listScopeAdvisors as listScopeAdvisorsDomain,
  type AdvisorLiveRequirement,
  type BulkReassignItem,
  type BulkReassignResult,
  type ListingRequirementRow,
  type OversightFilters,
  type OversightResult,
  type ScopeAdvisor,
} from '../domain/oversight';
import {
  getIntakeReport as getIntakeReportDomain,
  getRequirementsFunnel as getRequirementsFunnelDomain,
  type IntakeReport,
  type ReportFilters,
  type RequirementFunnel,
} from '../domain/requirement-reports';

// ---------------------------------------------------------------------------
// Requirements oversight
// ---------------------------------------------------------------------------

export async function getRequirementsOversight(
  filters?: OversightFilters,
): Promise<ServerActionResult<OversightResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getRequirementsOversight');
  try {
    return { data: await listOversightDomain(actor, filters ?? {}), error: null };
  } catch (e) {
    return domainFailure(e, 'getRequirementsOversight');
  }
}

export async function getScopeAdvisors(): Promise<ServerActionResult<ScopeAdvisor[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.reassign')) return domainFailure(new Error('forbidden'), 'getScopeAdvisors');
  try {
    return { data: await listScopeAdvisorsDomain(actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getScopeAdvisors');
  }
}

/**
 * Hand several requirements to one advisor, with one note. Per-row outcomes come
 * back in the result — a partial success is a success with `failed > 0`, not an
 * error, so the screen can say which rows did not move and why.
 */
export async function bulkReassignRequirements(
  items: BulkReassignItem[],
  toAdvisorId: string,
  note: string | null | undefined,
): Promise<ServerActionResult<BulkReassignResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'requirement.reassign')) return domainFailure(new Error('forbidden'), 'bulkReassignRequirements');
  try {
    const data = await bulkReassignDomain(items, toAdvisorId, note, actor);
    revalidatePath('/admin/requirements');
    revalidatePath('/admin/advisor');
    revalidatePath('/admin/intake');
    revalidatePath('/admin/users');
    for (const o of data.outcomes) if (o.ok) revalidatePath(`/admin/requirements/${o.requirementId}`);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'bulkReassignRequirements');
  }
}

export async function getAdvisorLiveRequirements(
  advisorId: string,
): Promise<ServerActionResult<AdvisorLiveRequirement[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.reassign')) return domainFailure(new Error('forbidden'), 'getAdvisorLiveRequirements');
  try {
    return { data: await getAdvisorLiveDomain(advisorId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getAdvisorLiveRequirements');
  }
}

export async function getRequirementsForListing(
  listingId: string,
): Promise<ServerActionResult<ListingRequirementRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getRequirementsForListing');
  try {
    return { data: await getRequirementsForListingDomain(listingId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getRequirementsForListing');
  }
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export async function getRequirementsFunnelReport(
  filters?: ReportFilters,
): Promise<ServerActionResult<RequirementFunnel>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getRequirementsFunnelReport');
  try {
    return { data: await getRequirementsFunnelDomain(actor, filters ?? {}), error: null };
  } catch (e) {
    return domainFailure(e, 'getRequirementsFunnelReport');
  }
}

export async function getIntakeReport(filters?: ReportFilters): Promise<ServerActionResult<IntakeReport>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getIntakeReport');
  try {
    return { data: await getIntakeReportDomain(actor, filters ?? {}), error: null };
  } catch (e) {
    return domainFailure(e, 'getIntakeReport');
  }
}
