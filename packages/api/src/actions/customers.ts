'use server';
/**
 * Server Actions for customer operations (implementation plan Stage 2, Phase
 * 2.2). The portal's entry point into `domain/customers.ts`.
 *
 * ---------------------------------------------------------------------------
 * The shape every action in this folder has
 * ---------------------------------------------------------------------------
 * stage-2.md §2.1 architecture rule 1, in the same order every time:
 *
 *   1. resolve the actor            `resolveActor()`
 *   2. (writes) refuse blocked staff `assertActiveAssignment()`
 *   3. ask the one matrix            `couldAct()`, then `can()` in the domain fn
 *   4. call the domain function
 *   5. revalidate
 *   6. return `ServerActionResult<T>`
 *
 * Steps 1–4 are deliberately visible in each function rather than hidden in a
 * wrapper: `__tests__/actions-permissions.test.ts` scans this folder and fails
 * any exported action whose own body never reaches the matrix. A helper that
 * authorized on the action's behalf would pass the scan while reintroducing
 * exactly the defect it exists to catch (`workflow_diagnosis.md` §6.8, §6.12 —
 * gates that checked a role list and no ownership, or nothing at all).
 *
 * **The action asks `couldAct`, the domain function asks `can`.** They are two
 * different questions and both are needed:
 *
 * - `couldAct(actor, action)` is resource-free: "is this action in this role's
 *   repertoire at all". A customer has no city of its own — its requirements and
 *   inquiries do, and they can span cities — so a wrapper cannot build a
 *   meaningful `ResourceScope` before the domain function has loaded them.
 *   Calling `can()` with an empty scope here would be fail-closed and deny every
 *   scoped role before the real check ran.
 * - `can(actor, action, resource)` inside the domain function is the
 *   **enforcement point**: it runs in the write transaction, on facts loaded
 *   there, over every place the customer is visible in, so a role or assignment
 *   change committed mid-request cannot be missed.
 *
 * A `couldAct` pass is never an authorization. Where the two could disagree, the
 * transactional one wins.
 *
 * **Why `assertActiveAssignment()` as well as the matrix.** `can()` already
 * denies every write to a `blocked` actor. `assertActiveAssignment()` is called
 * anyway because it returns `ASSIGNMENT_BLOCKED` with the message the portal
 * renders for a blocked member of staff, where the matrix would say
 * `FORBIDDEN` — the same reason the existing call-center actions call it
 * (CLAUDE.md: `blocked` passes middleware read-only and is enforced at the
 * action layer).
 *
 * ---------------------------------------------------------------------------
 * Error shape
 * ---------------------------------------------------------------------------
 * `domainFailure(e, …)` maps whatever the domain layer threw onto an `AppError`
 * while keeping the bare wire code in `message` — `contact_belongs_to_other_customer`,
 * `customer_merged`, `illegal_transition` — because those strings are API
 * (Stage 2 architecture rule 4). `addCustomerContact` additionally forwards the
 * conflicting customer's id, which the domain layer attaches only for an actor
 * who may merge.
 */

import { revalidatePath } from 'next/cache';

import { type ServerActionResult } from '../errors';
import { assertActiveAssignment } from '../session-security';
import { couldAct, resolveActor } from '../domain';
import {
  addCustomerContact as addCustomerContactDomain,
  getCustomer360 as getCustomer360Domain,
  mergeCustomers as mergeCustomersDomain,
  removeCustomerContact as removeCustomerContactDomain,
  searchCustomers as searchCustomersDomain,
  setCustomerStatus as setCustomerStatusDomain,
  updateCustomer as updateCustomerDomain,
  type AddCustomerContactInput,
  type Customer360,
  type CustomerContactRow,
  type CustomerSearchResult,
  type CustomerUpdateResult,
  type MergeCustomersResult,
  type UpdateCustomerPatch,
} from '../domain/customers';
import { domainErrorData, domainFailure, toAppError } from '../domain/errors';
import type { AppError } from '../errors';
import type { CustomerStatus } from '@Gezalink/database';

/**
 * `addCustomerContact`'s result, which carries one thing a plain
 * `ServerActionResult` cannot.
 *
 * `uq_customer_contact_kind_value` is unique across customers (D7), so a number
 * another customer already holds is a refusal. For an actor who may **merge**,
 * the useful next step is that other customer — so the id travels back beside
 * the error rather than in it, and the UI can offer the merge instead of leaving
 * the agent at a dead end. The domain layer decides whether to expose it
 * (`can('customer.merge')`); this type is only the channel.
 */
export type AddCustomerContactOutcome =
  | { data: CustomerContactRow; error: null; conflict?: undefined }
  | { data: null; error: AppError; conflict: { customer_id: string } | null };

/** Pages a customer write can change. Stage 3.4 moves these to `/admin/customers`. */
function revalidateCustomer(customerId: string): void {
  revalidatePath('/admin/call-center/customers');
  revalidatePath(`/admin/call-center/customers/${customerId}`);
}

export async function getCustomer360(customerId: string): Promise<ServerActionResult<Customer360>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  // Pre-flight only. The authoritative decision is per-place inside
  // getCustomer360, which knows the customer's cities and owning advisors.
  if (!couldAct(actor, 'customer.read')) return domainFailure(new Error('forbidden'), 'getCustomer360');
  try {
    return { data: await getCustomer360Domain(customerId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getCustomer360');
  }
}

export async function searchCustomers(
  query: string,
  opts?: { limit?: number },
): Promise<ServerActionResult<CustomerSearchResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'customer.find')) return domainFailure(new Error('forbidden'), 'searchCustomers');
  try {
    return { data: await searchCustomersDomain(query, actor, opts ?? {}), error: null };
  } catch (e) {
    return domainFailure(e, 'searchCustomers');
  }
}

export async function updateCustomer(
  customerId: string,
  patch: UpdateCustomerPatch,
): Promise<ServerActionResult<CustomerUpdateResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  // Resource-free pre-flight: a role with no `customer.update` grant at all is
  // refused here; the per-customer decision is in the domain transaction.
  if (!couldAct(actor, 'customer.update')) return domainFailure(new Error('forbidden'), 'updateCustomer');
  try {
    const data = await updateCustomerDomain(customerId, patch, actor);
    revalidateCustomer(customerId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'updateCustomer');
  }
}

export async function addCustomerContact(
  customerId: string,
  input: AddCustomerContactInput,
): Promise<AddCustomerContactOutcome> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error, conflict: null };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error, conflict: null };
  if (!couldAct(actor, 'customer.update')) {
    return { data: null, error: toAppError(new Error('forbidden'), 'addCustomerContact'), conflict: null };
  }
  try {
    const data = await addCustomerContactDomain(customerId, input, actor);
    revalidateCustomer(customerId);
    return { data, error: null };
  } catch (e) {
    const other = domainErrorData(e);
    const conflict = typeof other?.customer_id === 'string' ? { customer_id: other.customer_id } : null;
    return { data: null, error: toAppError(e, 'addCustomerContact'), conflict };
  }
}

export async function removeCustomerContact(contactId: string): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'customer.update')) return domainFailure(new Error('forbidden'), 'removeCustomerContact');
  try {
    const data = await removeCustomerContactDomain(contactId, actor);
    revalidatePath('/admin/call-center/customers');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'removeCustomerContact');
  }
}

export async function setCustomerStatus(
  customerId: string,
  status: CustomerStatus,
  reason?: string | null,
): Promise<ServerActionResult<{ id: string; status: CustomerStatus }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'customer.set_status')) return domainFailure(new Error('forbidden'), 'setCustomerStatus');
  try {
    const data = await setCustomerStatusDomain(customerId, status, reason ?? null, actor);
    revalidateCustomer(customerId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'setCustomerStatus');
  }
}

export async function mergeCustomers(
  sourceId: string,
  targetId: string,
  note?: string | null,
): Promise<ServerActionResult<MergeCustomersResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'customer.merge')) return domainFailure(new Error('forbidden'), 'mergeCustomers');
  try {
    const data = await mergeCustomersDomain(sourceId, targetId, actor, note ?? null);
    revalidateCustomer(targetId);
    revalidateCustomer(sourceId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'mergeCustomers');
  }
}
