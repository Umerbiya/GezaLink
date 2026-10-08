'use server';
/**
 * Server Actions for offers and negotiation (implementation plan Stage 2,
 * Phase 2.7): the one offers queue and detail, drafting and submitting or
 * answering on a party's behalf, and the ghost ladder's three writers.
 *
 * Same six steps, in the same order, as `actions/advisor.ts` (stage-2.md §2.1
 * architecture rule 1): resolve the actor; refuse blocked staff on a **write**
 * (acting for a party, drafting, dialling a ghost are exactly the "new work" a
 * blocked actor is excluded from); ask the matrix (`couldAct` here — a thin
 * wrapper does not know the row yet — and `can` against the real offer inside the
 * domain function); call the domain function; revalidate; return
 * `ServerActionResult<T>`.
 *
 * `respondOnBehalf` has no `couldAct` gate of its own: which row of the matrix
 * applies (`offer.customer_side_respond` or `offer.property_side_respond`) depends
 * on the party being answered for, and the domain function reads it. An advisor
 * answering for the property side gets `advisor_cannot_act_for_property_side`
 * rather than a bare `FORBIDDEN` (D4).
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
  draftOffer as draftOfferDomain,
  findGhostIdentityMatches as findGhostIdentityMatchesDomain,
  getOfferDetail as getOfferDetailDomain,
  getOffersQueue as getOffersQueueDomain,
  type OfferQueueScopeFilters,
  logGhostCallAttempt as logGhostCallAttemptDomain,
  resolveGhostOffPlatform as resolveGhostOffPlatformDomain,
  respondOnBehalf as respondOnBehalfDomain,
  submitOnBehalf as submitOnBehalfDomain,
  type GhostIdentityMatch,
  type LogGhostCallResult,
  type OfferDetail,
  type OfferQueueFilter,
  type OfferQueueRow,
  type OfferTermsInput,
  type OffPlatformKind,
  type RespondOnBehalfInput,
  type RespondOnBehalfResult,
  type SubmitOnBehalfInput,
} from '../domain/offers';

/** Pages an offer write can change (Stage 3 replaces the legacy ones). */
function revalidateOffer(offerId?: string | null): void {
  revalidatePath('/admin/advisor');
  revalidatePath('/admin/offers');
  revalidatePath('/admin/intake');
  if (offerId) revalidatePath(`/admin/offers/${offerId}`);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * The actor's offers queue — the advisor's by requirement, intake's property-side
 * ghosts, an admin's scope — replacing `getAdvisorOfferQueue` and
 * `getGhostOfferQueue`. Reads skip `assertActiveAssignment()`: `blocked` keeps its
 * existing work visible.
 */
export async function getOffersQueue(
  filter?: OfferQueueFilter | null,
  opts?: Pick<OfferQueueScopeFilters, 'requirementId' | 'cityId' | 'subCityId' | 'advisorId'>,
): Promise<ServerActionResult<OfferQueueRow[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'offer.read')) return domainFailure(new Error('forbidden'), 'getOffersQueue');
  try {
    return { data: await getOffersQueueDomain(actor, { ...opts, filter }), error: null };
  } catch (e) {
    return domainFailure(e, 'getOffersQueue');
  }
}

export async function getOfferDetail(offerId: string): Promise<ServerActionResult<OfferDetail>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'offer.read')) return domainFailure(new Error('forbidden'), 'getOfferDetail');
  try {
    return { data: await getOfferDetailDomain(offerId, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getOfferDetail');
  }
}

export async function findGhostIdentityMatches(
  listingId: string,
  query: { name?: string; phone?: string },
): Promise<ServerActionResult<GhostIdentityMatch[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'offer.resolve_off_platform')) {
    return domainFailure(new Error('forbidden'), 'findGhostIdentityMatches');
  }
  try {
    return { data: await findGhostIdentityMatchesDomain(listingId, query, actor), error: null };
  } catch (e) {
    return domainFailure(e, 'findGhostIdentityMatches');
  }
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** The advisor drafts an offer; the customer confirms it. */
export async function draftOffer(input: OfferTermsInput): Promise<ServerActionResult<{ offerId: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.draft')) return domainFailure(new Error('forbidden'), 'draftOffer');
  try {
    const data = await draftOfferDomain(input, actor);
    revalidateOffer(data.offerId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'draftOffer');
  }
}

/** Submit an offer on the customer's behalf, on a recorded call. */
export async function submitOfferOnBehalf(
  input: SubmitOnBehalfInput,
): Promise<ServerActionResult<{ offerId: string; callRecordId: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.submit')) return domainFailure(new Error('forbidden'), 'submitOfferOnBehalf');
  try {
    const data = await submitOnBehalfDomain(input, actor);
    revalidateOffer(data.offerId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'submitOfferOnBehalf');
  }
}

/** Answer an offer for a party who could not, on a recorded call (D4: never the property side for an advisor). */
export async function respondOnBehalf(input: RespondOnBehalfInput): Promise<ServerActionResult<RespondOnBehalfResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  // Which row applies depends on the party; the domain reads it. This only turns
  // away actors who could answer for neither side.
  if (!couldAct(actor, 'offer.customer_side_respond') && !couldAct(actor, 'offer.property_side_respond')) {
    return domainFailure(new Error('forbidden'), 'respondOnBehalf');
  }
  try {
    const data = await respondOnBehalfDomain(input, actor);
    revalidateOffer(input.offerId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'respondOnBehalf');
  }
}

/** Log a dial on a ghosted offer. The third attempt closes it. */
export async function logGhostCallAttempt(
  offerId: string,
  disposition: unknown,
  note?: string | null,
  callReference?: string | null,
): Promise<ServerActionResult<LogGhostCallResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.ghost_call')) return domainFailure(new Error('forbidden'), 'logGhostCallAttempt');
  try {
    const data = await logGhostCallAttemptDomain(offerId, { disposition, note }, callReference, actor);
    revalidateOffer(offerId);
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'logGhostCallAttempt');
  }
}

/** The lister closed off-platform: close the ghost and move the listing. */
export async function resolveGhostOffPlatform(
  offerId: string,
  kind: OffPlatformKind,
  note: string,
  matchedRef?: { kind: 'offer' | 'inquiry'; id: string },
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.resolve_off_platform')) {
    return domainFailure(new Error('forbidden'), 'resolveGhostOffPlatform');
  }
  try {
    const data = await resolveGhostOffPlatformDomain(offerId, kind, note, matchedRef, actor);
    revalidateOffer(offerId);
    revalidatePath('/admin/listings');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'resolveGhostOffPlatform');
  }
}
