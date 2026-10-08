'use server';
/**
 * Server Actions for the intake inbox and dashboard (implementation plan
 * Stage 2, Phase 2.4). The portal's entry point into
 * `domain/intake-queues.ts`.
 *
 * These are **reads**, so two things differ from the write wrappers in
 * `actions/requirements.ts`:
 *
 *  - no `assertActiveAssignment()`. `blocked` means "no new work, existing work
 *    continues" (`permissions.ts`'s `Actor.assignmentStatus`), and `can()`
 *    already keeps read actions for a blocked actor while refusing every write.
 *    Calling the write gate here would lock a blocked agent out of their own
 *    queue, which is the opposite of what the status means.
 *  - the matrix is asked about the role, not about a row. A queue has no single
 *    resource; the scope is applied inside the query by the domain function
 *    (`assertCouldAct` + a `where` fragment), so an out-of-scope row is never
 *    returned rather than returned and then refused.
 */

import { type ServerActionResult } from '../errors';
import { couldAct, resolveActor } from '../domain';
import { domainFailure } from '../domain/errors';
import {
  getIntakeDashboard as getIntakeDashboardDomain,
  getIntakeInbox as getIntakeInboxDomain,
  listIntakeSubCities as listIntakeSubCitiesDomain,
  type IntakeDashboard,
  type IntakeInboxFilters,
  type IntakeInboxRow,
  type IntakeSubCity,
} from '../domain/intake-queues';

export async function getIntakeInbox(
  filters?: IntakeInboxFilters,
): Promise<ServerActionResult<{ rows: IntakeInboxRow[]; nextCursor: string | null; total: number }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getIntakeInbox');
  try {
    return { data: await getIntakeInboxDomain(actor, filters ?? {}), error: null };
  } catch (e) {
    return domainFailure(e, 'getIntakeInbox');
  }
}

export async function getIntakeDashboard(): Promise<ServerActionResult<IntakeDashboard>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getIntakeDashboard');
  try {
    return { data: await getIntakeDashboardDomain(actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getIntakeDashboard');
  }
}

export async function getIntakeSubCities(): Promise<ServerActionResult<IntakeSubCity[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'requirement.read')) return domainFailure(new Error('forbidden'), 'getIntakeSubCities');
  try {
    return { data: await listIntakeSubCitiesDomain(actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getIntakeSubCities');
  }
}
