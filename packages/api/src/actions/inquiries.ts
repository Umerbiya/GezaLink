'use server';
/**
 * Server Actions for inquiry handling (implementation plan Stage 2, Phase 2.3).
 * The portal's entry point into `domain/inquiries.ts`.
 *
 * Same shape as `actions/customers.ts`, in the same order every time
 * (stage-2.md §2.1 architecture rule 1):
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
 * exported action whose own source never reaches the matrix. A helper that
 * authorized on the action's behalf would pass the scan while reintroducing the
 * defect it exists to catch.
 *
 * **`couldAct` here, `can` in the domain function.** An inquiry's place comes
 * from its listing, or — when it has none — from its customer's requirements and
 * other inquiries. None of that is known before the domain function has loaded
 * it inside the write transaction, and `can()` with an empty `ResourceScope` is
 * fail-closed, so it would deny every scoped intake agent before the real check
 * ran. `couldAct` is the resource-free "is this action in this role's
 * repertoire"; `canReachInquiry` / `canReachCustomer` are the enforcement point.
 *
 * The public marketplace entry points are **not** here. `create_inquiry` and
 * `create_find_me_request` authorize in SQL from `auth.uid()`, and their
 * wrappers live in `public/inquiries.ts` — a guest has no `Actor` to resolve.
 */

import { revalidatePath } from 'next/cache';

import { type ServerActionResult } from '../errors';
import { assertActiveAssignment } from '../session-security';
import { couldAct, resolveActor } from '../domain';
import {
  getInquiryDetail as getInquiryDetailDomain,
  linkInquiry as linkInquiryDomain,
  logInboundInquiry as logInboundInquiryDomain,
  markInquirySpam as markInquirySpamDomain,
  markInquiryUnreachable as markInquiryUnreachableDomain,
  type InquiryDetail,
  type LinkInquiryCustomer,
  type LinkInquiryResult,
  type LinkInquiryTarget,
  type LogInboundInquiryInput,
  type LogInboundInquiryResult,
} from '../domain/inquiries';
import { domainFailure } from '../domain/errors';

/** Pages an inquiry write can change: the inbox and the dashboard it feeds. */
function revalidateIntake(): void {
  revalidatePath('/admin/intake');
}

export async function getInquiryDetail(inquiryId: string): Promise<ServerActionResult<InquiryDetail>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  // Pre-flight only. An inquiry's place is its listing's, or its customer's — the
  // domain function loads both and asks `canReachInquiry`.
  if (!couldAct(actor, 'inquiry.handle')) return domainFailure(new Error('forbidden'), 'getInquiryDetail');
  try {
    return { data: await getInquiryDetailDomain(inquiryId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getInquiryDetail');
  }
}

export async function logInboundInquiry(
  input: LogInboundInquiryInput,
): Promise<ServerActionResult<LogInboundInquiryResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  // Pre-flight only; the per-customer decision is in the domain transaction.
  // Both cells are asked because the call captures a person AND files an
  // inquiry: `inquiry.handle` alone would let a role that cannot create a
  // customer reach `_find_or_create_customer`.
  if (!couldAct(actor, 'inquiry.handle') || !couldAct(actor, 'customer.create')) {
    return domainFailure(new Error('forbidden'), 'logInboundInquiry');
  }
  try {
    const data = await logInboundInquiryDomain(input, actor);
    revalidateIntake();
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'logInboundInquiry');
  }
}

export async function linkInquiry(
  inquiryId: string,
  who: LinkInquiryCustomer,
  target: LinkInquiryTarget,
): Promise<ServerActionResult<LinkInquiryResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'inquiry.handle')) return domainFailure(new Error('forbidden'), 'linkInquiry');
  try {
    const data = await linkInquiryDomain(inquiryId, who, target, actor);
    revalidateIntake();
    revalidatePath(`/admin/customers/${data.customerId}`);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'linkInquiry');
  }
}

export async function markInquiryUnreachable(
  inquiryId: string,
  note: string,
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'inquiry.handle')) return domainFailure(new Error('forbidden'), 'markInquiryUnreachable');
  try {
    const data = await markInquiryUnreachableDomain(inquiryId, note, actor);
    revalidateIntake();
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'markInquiryUnreachable');
  }
}

export async function markInquirySpam(
  inquiryId: string,
  note: string,
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'inquiry.handle')) return domainFailure(new Error('forbidden'), 'markInquirySpam');
  try {
    const data = await markInquirySpamDomain(inquiryId, note, actor);
    revalidateIntake();
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'markInquirySpam');
  }
}
