/**
 * Offers and negotiation (implementation plan Stage 2, Phase 2.7).
 *
 * ---------------------------------------------------------------------------
 * What this replaces
 * ---------------------------------------------------------------------------
 * - `offers.ts`'s admin read models (`getAdvisorOfferQueue`, `getAdvisorOfferDetail`)
 *   and its two on-behalf writers (`respondToOfferOnBehalf`, `submitOfferOnBehalf`),
 *   which resolved a customer identity by hand, addressed a *lead*, and authorized
 *   by `_require_call_center_agent`;
 * - `ghost-offers.ts`'s writers, which moved `offers.status` directly;
 * - `OfferAdvisorAction` writes (`nudgePropertySide` and `logActivity` already took
 *   those over in Phase 2.5).
 *
 * ---------------------------------------------------------------------------
 * The rules (stage-2.md §2.7, `workflow_diagnosis.md` D4)
 * ---------------------------------------------------------------------------
 * 1. **The offer's advisor is the requirement's current advisor.** Nothing here
 *    reads `offers.assigned_advisor_id`; reassigning a requirement moves its
 *    offers' advisor surface with it and there is nothing to keep in step.
 * 2. **An advisor never speaks for the property side** (D4: the advisor represents
 *    the customer, and answering for the lister as well is a conflict of interest).
 *    The matrix says `NEVER`, and this file raises `advisor_cannot_act_for_property_side`
 *    ahead of the matrix so the refusal carries the code the clients map copy for;
 *    the SQL (`respond_offer_on_behalf`) refuses it too.
 * 3. **Whose turn it is lives in `status_v2`** — `submitted` is the property
 *    side's, `countered` the customer's. A ghost is `ghost_at IS NOT NULL`, never
 *    a status. A ghost exit is `_transition_offer(→expired, 'ghost_exit')` and
 *    **never touches the requirement's status**.
 * 4. **One SQL implementation of every offer move.** `respondOnBehalf`,
 *    `submitOnBehalf` and `draftOffer` call the same RPCs the customer-facing paths
 *    do (`_apply_offer_response` underneath), through `callRpcAs(actor)`, so
 *    `auth.uid()` is the actor and the SQL authorizes again.
 *
 * Domain modules carry no `'use server'` and cannot import `notifications.ts`, so
 * the in-app rows the ghost exit writes are Prisma inserts inside the transaction,
 * exactly as `nudgePropertySide` does.
 */

import {
  prisma,
  Prisma,
  type OfferStatusV2,
  type RequirementStatus,
} from '@Gezalink/database';

import { describeCall, dispositionToActionOutcome, validateCallLog } from '../call-disposition';
import { callRpcAs } from '../rpc-core';
import { type Db, canReachCustomer, customerFacts } from './customers';
import { DomainError } from './errors';
import {
  assertCan,
  assertCouldAct,
  can,
  type Actor,
  type ResourceScope,
} from './permissions';

function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx), { timeout: 20_000 });
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** How many logged dials end a ghost. */
export const GHOST_EXIT_ATTEMPTS = 3;
/** How many days in ghost end it, with or without dials (the cron's backstop). */
export const GHOST_EXIT_DAYS = 5;

export const OFFER_ACTIONS = ['accept', 'decline', 'counter'] as const;
export type OfferAction = (typeof OFFER_ACTIONS)[number];

export const CALL_OUTCOMES = ['reached_declined', 'reached_continuing', 'unreachable_documented'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export type OfferParty = 'tenant' | 'owner';

/** The live negotiation states. */
export const LIVE_OFFER_STATES: readonly OfferStatusV2[] = ['draft', 'submitted', 'countered'];
/** The ones a ghost can be in: a draft is between the customer and their advisor. */
const GHOSTABLE_STATES: readonly OfferStatusV2[] = ['submitted', 'countered'];

const DECIMAL_2 = /^\d+(\.\d{1,2})?$/;

// ---------------------------------------------------------------------------
// Facts + scope (re-homed from activities.ts, which carried it until this phase)
// ---------------------------------------------------------------------------

export interface OfferFacts {
  id: string;
  listingId: string;
  requirementId: string | null;
  customerId: string | null;
  customerProfileId: string | null;
  statusV2: OfferStatusV2 | null;
  /** The legacy column, derived from `status_v2` by `trg_offer_legacy_status`; read only on a pre-backfill row. */
  legacyStatus: string;
  ghostAt: Date | null;
  listingResponderId: string;
  cityId: string | null;
  subCityId: string | null;
  currentAdvisorId: string | null;
  requirementStatus: RequirementStatus | null;
}

export async function offerFacts(db: Db, offerId: string): Promise<OfferFacts> {
  const row = await db.offer.findUnique({
    where: { id: offerId },
    select: {
      id: true,
      listing_id: true,
      requirement_id: true,
      customer_id: true,
      status: true,
      status_v2: true,
      ghost_at: true,
      listing: {
        select: {
          owner_id: true,
          local_broker_id: true,
          sub_city_id: true,
          sub_city: { select: { city_id: true } },
        },
      },
      customer: { select: { profile_id: true } },
      requirement: { select: { current_advisor_id: true, status: true } },
    },
  });
  if (!row) throw new DomainError('offer_not_found');

  return {
    id: row.id,
    listingId: row.listing_id,
    requirementId: row.requirement_id,
    customerId: row.customer_id,
    customerProfileId: row.customer?.profile_id ?? null,
    statusV2: row.status_v2,
    legacyStatus: row.status,
    ghostAt: row.ghost_at,
    // `coalesce(local_broker_id, owner_id)` — `respond_offer`'s own responder rule.
    listingResponderId: row.listing.local_broker_id ?? row.listing.owner_id,
    cityId: row.listing.sub_city.city_id,
    subCityId: row.listing.sub_city_id,
    currentAdvisorId: row.requirement?.current_advisor_id ?? null,
    requirementStatus: row.requirement?.status ?? null,
  };
}

export function offerScopeOf(f: OfferFacts): ResourceScope {
  return {
    cityId: f.cityId,
    subCityId: f.subCityId,
    currentAdvisorId: f.currentAdvisorId,
    requirementStatus: f.requirementStatus,
    customerProfileId: f.customerProfileId,
    listingResponderId: f.listingResponderId,
  };
}

export async function assertCanReadOffer(db: Db, actor: Actor, offerId: string): Promise<OfferFacts> {
  const facts = await offerFacts(db, offerId);
  // An offer with no requirement yet (a pre-backfill row) falls back to the
  // customer's own places, so oversight does not disappear for exactly the rows
  // that need it most.
  if (can(actor, 'offer.read', offerScopeOf(facts))) return facts;
  if (facts.customerId && canReachCustomer(actor, 'offer.read', await customerFacts(db, facts.customerId))) {
    return facts;
  }
  assertCan(actor, 'offer.read', {});
  return facts;
}

const OUTREACH_STATUSES_LEGACY: readonly string[] = ['awaiting_owner', 'awaiting_tenant', 'ghost'];

/** A live negotiation worth chasing: the property side's turn, the customer's, or gone quiet. */
export function offerIsLive(f: OfferFacts): boolean {
  if (f.statusV2) return GHOSTABLE_STATES.includes(f.statusV2);
  if (f.ghostAt) return true;
  return OUTREACH_STATUSES_LEGACY.includes(f.legacyStatus);
}

/** True when the property side is the one being waited on. */
export function propertySideTurn(f: OfferFacts): boolean {
  if (f.statusV2) return f.statusV2 === 'submitted';
  return f.legacyStatus === 'awaiting_owner';
}

/** A ghost: nobody has answered for the SLA window. Never a draft, never terminal. */
export function offerIsGhost(f: OfferFacts): boolean {
  return f.ghostAt !== null && f.statusV2 !== null && GHOSTABLE_STATES.includes(f.statusV2);
}

// ---------------------------------------------------------------------------
// RPC bridge
// ---------------------------------------------------------------------------

const BARE_CODE = /^[a-z][a-z0-9_]{2,63}$/;

async function rpcAsActor<T>(actor: Actor, fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await callRpcAs<T>({ id: actor.id }, fn, args);
  if (res.error) {
    // The bare RAISE EXCEPTION text is API (CLAUDE.md): it passes through verbatim.
    if (BARE_CODE.test(res.error.message)) throw new DomainError(res.error.message);
    throw new Error(`[offers] ${fn} failed: ${res.error.message}`);
  }
  return res.data as T;
}

function assertAmount(v: string | null | undefined, field: string): string {
  const s = v?.trim() ?? '';
  if (!DECIMAL_2.test(s)) throw new DomainError('invalid_amount', { detail: `${field}: ${JSON.stringify(v)}` });
  return s;
}

// ---------------------------------------------------------------------------
// Draft, and submit on behalf
// ---------------------------------------------------------------------------

export interface OfferTermsInput {
  requirementId: string;
  listingId: string;
  /** ETB decimal string: money never round-trips through a JS `number`. */
  amount: string;
  occupantCount: number;
  /** ISO `YYYY-MM-DD`. */
  moveInDate: string;
  moveInEnd?: string | null;
  leaseDurationMonths?: number | null;
  occupantType?: string | null;
  hasPets?: boolean;
}

/**
 * The advisor drafts an offer for their customer; the customer confirms it
 * (`confirm_offer_draft`, a consumer RPC). The property side hears nothing until
 * then. `offer.draft` is the current advisor's alone.
 */
export async function draftOffer(
  input: OfferTermsInput,
  actor: Actor,
  db?: Db,
): Promise<{ offerId: string }> {
  const amount = assertAmount(input.amount, 'amount');
  const reqFacts = await requirementScopeFor(db ?? prisma, input.requirementId);
  assertCan(actor, 'offer.draft', reqFacts);
  const offerId = await rpcAsActor<string>(actor, 'draft_offer', {
    p_requirement_id: { value: input.requirementId, cast: 'uuid' },
    p_listing_id: { value: input.listingId, cast: 'uuid' },
    p_amount: { value: amount, cast: 'numeric' },
    p_occupant_count: { value: input.occupantCount, cast: 'integer' },
    p_move_in_date: { value: input.moveInDate, cast: 'date' },
    p_lease_duration_months: { value: input.leaseDurationMonths ?? null, cast: 'integer' },
    p_occupant_type: { value: input.occupantType || null, cast: 'text' },
    p_has_pets: { value: input.hasPets ?? false, cast: 'boolean' },
    p_move_in_end: { value: input.moveInEnd || null, cast: 'date' },
  });
  return { offerId };
}

export interface SubmitOnBehalfInput extends OfferTermsInput {
  /** The verbal consent the advisor captured on the call. Mandatory (§11). */
  verbalConsent: string;
  callReference?: string | null;
}

/**
 * Submit an offer on the customer's behalf, on a recorded call. Keyed by the
 * requirement and the listing (there is no lead any more), and by the customer
 * through the requirement. The actor must be the requirement's current advisor.
 */
export async function submitOnBehalf(
  input: SubmitOnBehalfInput,
  actor: Actor,
  db?: Db,
): Promise<{ offerId: string; callRecordId: string }> {
  const amount = assertAmount(input.amount, 'amount');
  const consent = input.verbalConsent?.trim() ?? '';
  if (!consent) throw new DomainError('consent_required');

  const reqFacts = await requirementScopeFor(db ?? prisma, input.requirementId);
  assertCan(actor, 'offer.submit', reqFacts);
  const res = await rpcAsActor<{ offer_id: string; call_record_id: string }>(actor, 'submit_offer_on_behalf', {
    p_requirement_id: { value: input.requirementId, cast: 'uuid' },
    p_listing_id: { value: input.listingId, cast: 'uuid' },
    p_amount: { value: amount, cast: 'numeric' },
    p_occupant_count: { value: input.occupantCount, cast: 'integer' },
    p_move_in_date: { value: input.moveInDate, cast: 'date' },
    p_verbal_consent: { value: consent, cast: 'text' },
    p_lease_duration_months: { value: input.leaseDurationMonths ?? null, cast: 'integer' },
    p_occupant_type: { value: input.occupantType || null, cast: 'text' },
    p_has_pets: { value: input.hasPets ?? false, cast: 'boolean' },
    p_move_in_end: { value: input.moveInEnd || null, cast: 'date' },
    p_call_reference: { value: input.callReference?.trim() || null, cast: 'text' },
  });
  return { offerId: res.offer_id, callRecordId: res.call_record_id };
}

async function requirementScopeFor(db: Db, requirementId: string): Promise<ResourceScope> {
  const r = await db.propertyRequirement.findUnique({
    where: { id: requirementId },
    select: {
      status: true,
      current_advisor_id: true,
      city_id: true,
      primary_sub_city_id: true,
      customer: { select: { profile_id: true } },
    },
  });
  if (!r) throw new DomainError('requirement_not_found');
  return {
    cityId: r.city_id,
    subCityId: r.primary_sub_city_id,
    currentAdvisorId: r.current_advisor_id,
    requirementStatus: r.status,
    customerProfileId: r.customer.profile_id,
  };
}

// ---------------------------------------------------------------------------
// Respond on behalf
// ---------------------------------------------------------------------------

export interface RespondOnBehalfInput {
  offerId: string;
  /** Whose voice: the customer's ('tenant') or the property side's ('owner'). */
  onBehalfOf: OfferParty;
  action: OfferAction;
  callOutcome: CallOutcome;
  /** Mandatory (§11): the verbal consent captured on the call. */
  verbalConsent: string;
  /** ETB decimal string; required for `counter`. */
  counterAmount?: string | null;
  callReference?: string | null;
}

export interface RespondOnBehalfResult {
  /** The legacy status name (compat window, Stage 5.3 drops it). */
  status: string;
  state: OfferStatusV2;
  recipientId: string;
  callRecordId: string;
}

/**
 * Answer an offer for a party who could not, on a recorded call.
 *
 * - `tenant`: the requirement's **current advisor** (the matrix's `offer.customer_side_respond`).
 * - `owner`: an intake agent in the listing's city, a SubCity Admin in its
 *   sub-city, or `super_admin` (`offer.property_side_respond`). **Never the advisor.**
 */
export async function respondOnBehalf(
  input: RespondOnBehalfInput,
  actor: Actor,
  db?: Db,
): Promise<RespondOnBehalfResult> {
  if (!(OFFER_ACTIONS as readonly string[]).includes(input.action)) throw new DomainError('invalid_action');
  if (input.onBehalfOf !== 'tenant' && input.onBehalfOf !== 'owner') throw new DomainError('invalid_party');
  if (!(CALL_OUTCOMES as readonly string[]).includes(input.callOutcome)) throw new DomainError('invalid_call_outcome');
  const consent = input.verbalConsent?.trim() ?? '';
  if (!consent) throw new DomainError('consent_required');
  const counter = input.action === 'counter' ? assertAmount(input.counterAmount, 'counterAmount') : null;

  const facts = await offerFacts(db ?? prisma, input.offerId);
  if (input.onBehalfOf === 'owner') {
    // D4, ahead of the matrix so the client gets the code it has copy for.
    if (actor.role === 'advisor') throw new DomainError('advisor_cannot_act_for_property_side');
    assertCan(actor, 'offer.property_side_respond', offerScopeOf(facts));
  } else {
    assertCan(actor, 'offer.customer_side_respond', offerScopeOf(facts));
  }

  const res = await rpcAsActor<{ status: string; state: OfferStatusV2; recipient_id: string; call_record_id: string }>(
    actor,
    'respond_offer_on_behalf',
    {
      p_offer_id: { value: input.offerId, cast: 'uuid' },
      p_on_behalf_of: { value: input.onBehalfOf, cast: 'text' },
      p_action: { value: input.action, cast: 'text' },
      p_counter_amount: { value: counter, cast: 'numeric' },
      p_call_outcome: { value: input.callOutcome, cast: 'text' },
      p_verbal_consent: { value: consent, cast: 'text' },
      p_call_reference: { value: input.callReference?.trim() || null, cast: 'text' },
    },
  );
  return { status: res.status, state: res.state, recipientId: res.recipient_id, callRecordId: res.call_record_id };
}

// ---------------------------------------------------------------------------
// Ghosts
// ---------------------------------------------------------------------------

/**
 * Who may work a ghost. The matrix gives intake and the admins their scope and the
 * advisor "customer-side ghosts": an advisor chases their own customer, never the
 * lister (D4), and a ghost awaiting the property side is not theirs to dial.
 */
function assertGhostActor(actor: Actor, action: 'offer.ghost_call' | 'offer.resolve_off_platform', facts: OfferFacts): void {
  assertCan(actor, action, offerScopeOf(facts));
  if (actor.role === 'advisor' && propertySideTurn(facts)) {
    throw new DomainError('advisor_cannot_act_for_property_side', {
      detail: `offer ${facts.id} is waiting on the property side`,
    });
  }
}

export interface GhostExitResult {
  expired: boolean;
}

/**
 * The one terminal ghost exit — the cron's five-day backstop and the third logged
 * dial both come here, so the customer's message, the stale-inventory flag and the
 * audit rows cannot drift apart.
 *
 * `_transition_offer(→expired, 'ghost_exit')` and nothing else on the offer; **the
 * requirement is never touched** (§2.7). Re-checks that the offer is still a live
 * ghost under a row lock, so a party answering mid-sweep wins and this is a no-op.
 *
 * The listing is flagged for re-verification only when the unresponsive party was
 * the property side (`submitted`): a customer who never answered says nothing about
 * the inventory.
 */
export async function exitGhostOffer(
  db: Db,
  offerId: string,
  opts: { actorId: string | null; why: string },
): Promise<GhostExitResult> {
  const rows = await db.$queryRaw<{ status_v2: OfferStatusV2 | null; ghost_at: Date | null }[]>`
    SELECT status_v2, ghost_at FROM public.offers WHERE id = ${offerId}::uuid FOR UPDATE`;
  const row = rows[0];
  if (!row || !row.status_v2 || row.ghost_at === null || !GHOSTABLE_STATES.includes(row.status_v2)) {
    return { expired: false };
  }
  const propertyWasSilent = row.status_v2 === 'submitted';

  await db.$executeRaw`
    SELECT public._transition_offer(${offerId}::uuid, 'expired'::"OfferStatusV2", ${opts.actorId}::uuid, 'ghost_exit'::"OfferCloseReason")`;

  const facts = await offerFacts(db, offerId);
  const offer = await db.offer.findUnique({
    where: { id: offerId },
    select: { tenant_id: true, listing_id: true },
  });
  if (!offer) return { expired: true };

  await db.inAppNotification.create({
    data: {
      recipient_id: facts.customerProfileId ?? offer.tenant_id,
      template_id: 'offer_ghost_expired',
      payload: { offer_id: offerId, listing_id: offer.listing_id },
      title: 'Offer closed — send a new one',
      body: 'We couldn’t reach the other party on your offer. Send a new offer or explore similar listings.',
      deep_link: `/offers/${offerId}`,
    },
  });
  if (facts.currentAdvisorId && facts.currentAdvisorId !== opts.actorId) {
    await db.inAppNotification.create({
      data: {
        recipient_id: facts.currentAdvisorId,
        template_id: 'offer_ghost_expired_advisor',
        payload: { offer_id: offerId, listing_id: offer.listing_id, requirement_id: facts.requirementId },
        title: 'An offer closed after going quiet',
        body: 'An offer on your customer’s requirement closed without an answer. The requirement stays open.',
        deep_link: `/offers/${offerId}`,
      },
    });
  }

  const audit: Prisma.AuditLogCreateManyInput[] = [
    {
      action: 'offer_ghost_expired',
      entity_type: 'offer',
      entity_id: offerId,
      actor_id: opts.actorId,
      note: `Terminal ghost exit (${opts.why}).`,
    },
  ];
  if (propertyWasSilent) {
    await db.listing.updateMany({
      where: { id: offer.listing_id, reverification_flagged_at: null },
      data: { reverification_flagged_at: new Date() },
    });
    audit.push({
      action: 'listing_flagged_reverification',
      entity_type: 'listing',
      entity_id: offer.listing_id,
      actor_id: opts.actorId,
      note: 'Lister unreachable after ghost resolution — flagged for re-verification.',
    });
  }
  await db.auditLog.createMany({ data: audit });
  return { expired: true };
}

export interface LogGhostCallResult {
  attempts: number;
  expired: boolean;
}

/**
 * Log a dial on a ghost that did not itself drive the offer (no answer, left a
 * message, …). The attempt count stays derived from one source — the
 * `ghost_call_attempt` rows on `on_behalf_actions` — and the dial also
 * lands on the customer's narrative (`owner_outreach` when the property side was
 * rung, `call` when the customer was). At the third attempt the offer exits.
 */
export async function logGhostCallAttempt(
  offerId: string,
  call: { disposition: unknown; note?: string | null },
  callReference: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<LogGhostCallResult> {
  const parsed = validateCallLog(call);
  if (!parsed.ok) throw new DomainError('invalid_input', { detail: parsed.message });
  const { disposition } = parsed;
  const description = describeCall(disposition, call.note);

  return inTx(db, async (tx) => {
    const facts = await offerFacts(tx, offerId);
    assertGhostActor(actor, 'offer.ghost_call', facts);
    if (!offerIsGhost(facts)) throw new DomainError('offer_not_ghost', { detail: `offer ${offerId}` });

    const propertySide = propertySideTurn(facts);
    await tx.onBehalfAction.create({
      data: {
        agent_id: actor.id,
        offer_id: offerId,
        listing_id: facts.listingId,
        action_type: 'ghost_call_attempt',
        // A documentation row: the represented party is not acted on, only dialled.
        on_behalf_of: propertySide ? 'owner' : 'tenant',
        call_outcome: dispositionToActionOutcome(disposition),
        verbal_consent_note: description,
        call_reference: callReference?.trim() || null,
      },
    });

    if (facts.customerId) {
      await tx.activity.create({
        data: {
          customer_id: facts.customerId,
          requirement_id: facts.requirementId,
          listing_id: facts.listingId,
          offer_id: offerId,
          type: propertySide ? 'owner_outreach' : 'call',
          direction: 'outbound',
          disposition: propertySide ? null : disposition,
          body: description,
          actor_id: actor.id,
        },
      });
    }

    const attempts = await tx.onBehalfAction.count({
      where: { offer_id: offerId, action_type: 'ghost_call_attempt' },
    });
    if (attempts < GHOST_EXIT_ATTEMPTS) return { attempts, expired: false };

    const exit = await exitGhostOffer(tx, offerId, { actorId: actor.id, why: `${attempts} call attempts` });
    return { attempts, expired: exit.expired };
  });
}

export type OffPlatformKind = 'organic' | 'matched';

/**
 * §4 outcome 1 — the lister closed off-platform. Closes the ghost (terminal, no
 * terms were rejected) and takes the listing to its outside-platform status.
 * `matched` records a leakage-review audit action; `organic` the neutral one (a
 * soft per-lister signal, never an automatic accusation). The agent decides which;
 * this records it.
 *
 * The listing status is still a direct write: Phase 2.9's listing-unavailable
 * cascade owns "every closing path cascades identically" and will take it over.
 */
export async function resolveGhostOffPlatform(
  offerId: string,
  kind: OffPlatformKind,
  note: string,
  matchedRef: { kind: 'offer' | 'inquiry'; id: string } | undefined,
  actor: Actor,
  db?: Db,
): Promise<{ id: string }> {
  const text = note?.trim() ?? '';
  if (!text) throw new DomainError('note_required', { detail: 'a resolution note is required' });

  return inTx(db, async (tx) => {
    const facts = await offerFacts(tx, offerId);
    assertGhostActor(actor, 'offer.resolve_off_platform', facts);
    if (!offerIsGhost(facts)) throw new DomainError('offer_not_ghost', { detail: `offer ${offerId}` });

    const listing = await tx.listing.findUnique({
      where: { id: facts.listingId },
      select: { purpose: true },
    });
    if (!listing) throw new DomainError('listing_not_found');

    await tx.$executeRaw`
      SELECT public._transition_offer(${offerId}::uuid, 'expired'::"OfferStatusV2", ${actor.id}::uuid, 'ghost_exit'::"OfferCloseReason")`;
    await tx.listing.update({
      where: { id: facts.listingId },
      data: { status: listing.purpose === 'sale' ? 'sold_outside_platform' : 'rented_outside_platform' },
    });
    await tx.auditLog.create({
      data: {
        action: kind === 'matched' ? 'offer_closed_off_platform_matched' : 'offer_closed_off_platform_organic',
        entity_type: 'offer',
        entity_id: offerId,
        actor_id: actor.id,
        new_value: kind === 'matched' && matchedRef ? { matched: matchedRef } : undefined,
        note: `${
          kind === 'matched'
            ? 'Off-platform close MATCHED an on-platform party — flagged for leakage review'
            : 'Off-platform close (organic, no match)'
        }: ${text}`,
      },
    });
    return { id: offerId };
  });
}

export interface GhostIdentityMatch {
  kind: 'offer' | 'inquiry';
  id: string;
  name: string | null;
  contact: string | null;
}

/**
 * A plain lookup to help the agent decide organic vs matched on an off-platform
 * close — not an algorithm. On-platform offers and inquiries on the SAME listing
 * whose customer name or contact matches; the agent reads them and chooses.
 * Rewritten against customers: it used to join `profiles` and `leads`.
 */
export async function findGhostIdentityMatches(
  listingId: string,
  query: { name?: string; phone?: string },
  actor: Actor,
  db: Db = prisma,
): Promise<GhostIdentityMatch[]> {
  assertCouldAct(actor, 'offer.resolve_off_platform');
  const name = query.name?.trim();
  // Last nine digits: stored contacts are normalized (+251…), what an agent types is not.
  const digits = query.phone?.replace(/\D/g, '').slice(-9);
  if (!name && !digits) return [];

  const nameFilter = name ? { contains: name, mode: 'insensitive' as const } : undefined;
  const contactFilter = digits ? { contains: digits } : undefined;

  const customerWhere: Prisma.CustomerWhereInput = {
    OR: [
      ...(nameFilter ? [{ full_name: nameFilter }] : []),
      ...(contactFilter ? [{ contacts: { some: { value: contactFilter } } }] : []),
    ],
  };

  const [offers, inquiries] = await Promise.all([
    db.offer.findMany({
      where: { listing_id: listingId, customer: customerWhere },
      select: { id: true, customer: { select: { full_name: true, contacts: { select: { value: true }, take: 1 } } } },
      take: 20,
    }),
    db.inquiry.findMany({
      where: {
        listing_id: listingId,
        OR: [
          ...(nameFilter ? [{ contact_name: nameFilter }] : []),
          ...(contactFilter ? [{ contact_value: contactFilter }] : []),
          { customer: customerWhere },
        ],
      },
      select: { id: true, contact_name: true, contact_value: true },
      take: 20,
    }),
  ]);

  return [
    ...offers.map((o) => ({
      kind: 'offer' as const,
      id: o.id,
      name: o.customer?.full_name ?? null,
      contact: o.customer?.contacts[0]?.value ?? null,
    })),
    ...inquiries.map((i) => ({ kind: 'inquiry' as const, id: i.id, name: i.contact_name, contact: i.contact_value })),
  ];
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export const OFFER_QUEUE_FILTERS = ['awaiting_customer', 'awaiting_property', 'ghost', 'accepted', 'closed'] as const;
export type OfferQueueFilter = (typeof OFFER_QUEUE_FILTERS)[number];

export function isOfferQueueFilter(v: unknown): v is OfferQueueFilter {
  return (OFFER_QUEUE_FILTERS as readonly string[]).includes(v as string);
}

export const OFFER_QUEUE_LABELS: Record<OfferQueueFilter, string> = {
  awaiting_customer: 'Waiting on the customer',
  awaiting_property: 'Waiting on the property side',
  ghost: 'Gone quiet',
  accepted: 'Accepted',
  closed: 'Closed',
};

/** The `where` one filter means. A ghost is `ghost_at`, not a status, so the two waiting filters exclude it. */
export function offerFilterWhere(filter: OfferQueueFilter): Prisma.OfferWhereInput {
  switch (filter) {
    case 'awaiting_customer':
      return { status_v2: { in: ['draft', 'countered'] }, ghost_at: null };
    case 'awaiting_property':
      return { status_v2: 'submitted', ghost_at: null };
    case 'ghost':
      return { status_v2: { in: [...GHOSTABLE_STATES] }, ghost_at: { not: null } };
    case 'accepted':
      return { status_v2: 'accepted' };
    case 'closed':
      return { status_v2: { in: ['rejected', 'withdrawn', 'expired', 'fell_through'] } };
  }
}

/**
 * Which offers an actor's queue covers, as a `where` — or `null` for an actor with
 * no offer queue at all.
 *
 * - `advisor`: the offers of **their** requirements. Not `assigned_advisor_id`.
 * - `intake_agent`: property-side ghosts in their cities — the ghosts they can act on.
 * - `subcity_admin` / `city_admin`: their scope. `super_admin`: everything.
 */
export function offerScopeWhere(actor: Actor): Prisma.OfferWhereInput | null {
  switch (actor.role) {
    case 'advisor':
      return { requirement: { current_advisor_id: actor.id } };
    case 'intake_agent':
      return {
        status_v2: 'submitted',
        ghost_at: { not: null },
        listing: { sub_city: { city_id: { in: [...(actor.cityIds ?? [])] } } },
      };
    case 'subcity_admin':
      return { listing: { sub_city_id: { in: [...(actor.subCityIds ?? [])] } } };
    case 'city_admin':
      return { listing: { sub_city: { city_id: { in: [...(actor.cityIds ?? [])] } } } };
    case 'super_admin':
      return {};
    default:
      return null;
  }
}

export interface OfferQueueRow {
  id: string;
  state: OfferStatusV2;
  /** Whose move it is; `null` for an offer that is over. */
  awaiting: 'customer' | 'property' | null;
  ghost: boolean;
  ghostAt: Date | null;
  currentAmount: string;
  lastActorRole: 'tenant' | 'owner';
  rounds: number;
  callAttempts: number;
  customer: { id: string | null; name: string | null };
  advisor: { id: string | null; name: string | null };
  requirementId: string | null;
  listing: { id: string; title: string; price: string; subCity: string; city: string };
  createdAt: Date;
  updatedAt: Date;
}

const QUEUE_CAP = 500;

export function awaitingOf(state: OfferStatusV2): OfferQueueRow['awaiting'] {
  if (state === 'submitted') return 'property';
  if (state === 'countered' || state === 'draft') return 'customer';
  return null;
}

/**
 * The management narrowing of an offers queue (Phase 3.6): a city, a sub-city, an
 * advisor. These are ANDed **onto** `offerScopeWhere`, so they can only narrow what
 * the actor's role already reaches — passing another city's id returns nothing.
 * The place is the **listing's**, the same place `offerScopeWhere` judges
 * `subcity_admin` and `city_admin` by.
 */
export interface OfferQueueScopeFilters {
  filter?: OfferQueueFilter | null;
  requirementId?: string | null;
  cityId?: string | null;
  subCityId?: string | null;
  /** The advisor who owns the offer's requirement. */
  advisorId?: string | null;
}

export function offerScopeFilterWhere(f: OfferQueueScopeFilters): Prisma.OfferWhereInput[] {
  const out: Prisma.OfferWhereInput[] = [];
  if (f.cityId) out.push({ listing: { sub_city: { city_id: f.cityId } } });
  if (f.subCityId) out.push({ listing: { sub_city_id: f.subCityId } });
  if (f.advisorId) out.push({ requirement: { current_advisor_id: f.advisorId } });
  return out;
}

/**
 * One offers queue, with filters, for every role that has one — replacing
 * `getAdvisorOfferQueue` and `getGhostOfferQueue`. Oldest first within a filter, so
 * the cap (if ever hit) keeps the offers that have waited longest.
 */
export async function getOffersQueue(
  actor: Actor,
  filters: OfferQueueScopeFilters = {},
  db: Db = prisma,
): Promise<OfferQueueRow[]> {
  assertCouldAct(actor, 'offer.read');
  const scope = offerScopeWhere(actor);
  if (!scope) throw new DomainError('forbidden', { detail: `role ${actor.role} has no offers queue` });

  const where: Prisma.OfferWhereInput = {
    status_v2: { not: null },
    AND: [
      scope,
      ...(filters.filter ? [offerFilterWhere(filters.filter)] : []),
      ...(filters.requirementId ? [{ requirement_id: filters.requirementId }] : []),
      ...offerScopeFilterWhere(filters),
    ],
  };

  const rows = await db.offer.findMany({
    where,
    orderBy: { updated_at: 'asc' },
    take: QUEUE_CAP,
    select: {
      id: true,
      status_v2: true,
      ghost_at: true,
      current_amount: true,
      last_actor_role: true,
      customer_id: true,
      requirement_id: true,
      created_at: true,
      updated_at: true,
      customer: { select: { full_name: true } },
      requirement: { select: { current_advisor_id: true, current_advisor: { select: { full_name: true } } } },
      listing: {
        select: {
          id: true,
          title: true,
          price: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
        },
      },
      _count: {
        select: {
          events: true,
          on_behalf_actions: { where: { action_type: 'ghost_call_attempt' } },
        },
      },
    },
  });

  return rows.flatMap((o) => {
    if (!o.status_v2) return [];
    return [
      {
        id: o.id,
        state: o.status_v2,
        awaiting: awaitingOf(o.status_v2),
        ghost: o.ghost_at !== null && GHOSTABLE_STATES.includes(o.status_v2),
        ghostAt: o.ghost_at,
        currentAmount: o.current_amount.toString(),
        lastActorRole: o.last_actor_role,
        rounds: o._count.events,
        callAttempts: o._count.on_behalf_actions,
        customer: { id: o.customer_id, name: o.customer?.full_name ?? null },
        advisor: {
          id: o.requirement?.current_advisor_id ?? null,
          name: o.requirement?.current_advisor?.full_name ?? null,
        },
        requirementId: o.requirement_id,
        listing: {
          id: o.listing.id,
          title: o.listing.title,
          price: o.listing.price.toString(),
          subCity: o.listing.sub_city.name,
          city: o.listing.sub_city.city.name,
        },
        createdAt: o.created_at,
        updatedAt: o.updated_at,
      },
    ];
  });
}

export interface OfferEventRow {
  id: string;
  actorRole: 'tenant' | 'owner';
  type: string;
  amount: string | null;
  actorType: 'self' | 'call_center';
  onBehalfAgentName: string | null;
  createdAt: Date;
}

export interface OnBehalfRecord {
  id: string;
  actionType: string;
  onBehalfOf: string;
  callOutcome: string;
  agentName: string | null;
  counterAmount: string | null;
  callReference: string | null;
  createdAt: Date;
}

export interface OfferDetail {
  id: string;
  state: OfferStatusV2;
  closeReason: string | null;
  awaiting: OfferQueueRow['awaiting'];
  ghost: boolean;
  ghostAt: Date | null;
  backupQueuedAt: Date | null;
  customer: { id: string | null; name: string | null };
  advisor: { id: string | null; name: string | null; phone: string | null };
  requirementId: string | null;
  listing: { id: string; title: string; price: string; subCity: string; city: string };
  occupantCount: number;
  moveInDate: Date;
  moveInEnd: Date | null;
  leaseDurationMonths: number | null;
  occupantType: string | null;
  hasPets: boolean;
  initialAmount: string;
  currentAmount: string;
  lastActorRole: 'tenant' | 'owner';
  events: OfferEventRow[];
  onBehalf: OnBehalfRecord[];
  activities: Array<{
    id: string;
    type: string;
    direction: string | null;
    disposition: string | null;
    body: string | null;
    actorName: string | null;
    createdAt: Date;
  }>;
  listerTask: { id: string; trigger: string; attemptCount: number; slaDueAt: Date; overdue: boolean } | null;
  callAttempts: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * One offer in full: terms, the negotiation thread, the on-behalf records, the
 * activities logged against it and, while it is a ghost, the lister chase running
 * beside it. The advisor shown is the requirement's current advisor, so it follows
 * a reassignment.
 */
export async function getOfferDetail(offerId: string, actor: Actor, db: Db = prisma): Promise<OfferDetail> {
  await assertCanReadOffer(db, actor, offerId);

  const o = await db.offer.findUnique({
    where: { id: offerId },
    select: {
      id: true,
      status_v2: true,
      close_reason: true,
      ghost_at: true,
      backup_queued_at: true,
      customer_id: true,
      requirement_id: true,
      occupant_count: true,
      move_in_date: true,
      move_in_end_date: true,
      lease_duration_months: true,
      occupant_type: true,
      has_pets: true,
      initial_amount: true,
      current_amount: true,
      last_actor_role: true,
      created_at: true,
      updated_at: true,
      customer: { select: { full_name: true } },
      requirement: {
        select: { current_advisor_id: true, current_advisor: { select: { full_name: true, phone_number: true } } },
      },
      listing: {
        select: {
          id: true,
          title: true,
          price: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
        },
      },
      events: {
        orderBy: { created_at: 'asc' },
        select: {
          id: true,
          actor_role: true,
          type: true,
          amount: true,
          actor_type: true,
          created_at: true,
          on_behalf_agent: { select: { full_name: true } },
        },
      },
      on_behalf_actions: {
        orderBy: { created_at: 'asc' },
        select: {
          id: true,
          action_type: true,
          on_behalf_of: true,
          call_outcome: true,
          counter_amount: true,
          call_reference: true,
          created_at: true,
          agent: { select: { full_name: true } },
        },
      },
    },
  });
  if (!o || !o.status_v2) throw new DomainError('offer_not_found');

  const [activities, listerTask] = await Promise.all([
    db.activity.findMany({
      where: { offer_id: offerId },
      orderBy: { created_at: 'desc' },
      take: 100,
      select: {
        id: true,
        type: true,
        direction: true,
        disposition: true,
        body: true,
        created_at: true,
        actor: { select: { full_name: true } },
      },
    }),
    db.listerVerificationTask.findFirst({
      where: { offer_id: offerId, status: 'open' },
      select: { id: true, trigger: true, attempt_count: true, sla_due_at: true },
    }),
  ]);

  return {
    id: o.id,
    state: o.status_v2,
    closeReason: o.close_reason,
    awaiting: awaitingOf(o.status_v2),
    ghost: o.ghost_at !== null && GHOSTABLE_STATES.includes(o.status_v2),
    ghostAt: o.ghost_at,
    backupQueuedAt: o.backup_queued_at,
    customer: { id: o.customer_id, name: o.customer?.full_name ?? null },
    advisor: {
      id: o.requirement?.current_advisor_id ?? null,
      name: o.requirement?.current_advisor?.full_name ?? null,
      phone: o.requirement?.current_advisor?.phone_number ?? null,
    },
    requirementId: o.requirement_id,
    listing: {
      id: o.listing.id,
      title: o.listing.title,
      price: o.listing.price.toString(),
      subCity: o.listing.sub_city.name,
      city: o.listing.sub_city.city.name,
    },
    occupantCount: o.occupant_count,
    moveInDate: o.move_in_date,
    moveInEnd: o.move_in_end_date,
    leaseDurationMonths: o.lease_duration_months,
    occupantType: o.occupant_type,
    hasPets: o.has_pets,
    initialAmount: o.initial_amount.toString(),
    currentAmount: o.current_amount.toString(),
    lastActorRole: o.last_actor_role,
    events: o.events.map((e) => ({
      id: e.id,
      actorRole: e.actor_role,
      type: e.type,
      amount: e.amount?.toString() ?? null,
      actorType: e.actor_type,
      onBehalfAgentName: e.on_behalf_agent?.full_name ?? null,
      createdAt: e.created_at,
    })),
    onBehalf: o.on_behalf_actions.map((a) => ({
      id: a.id,
      actionType: a.action_type,
      onBehalfOf: a.on_behalf_of,
      callOutcome: a.call_outcome,
      agentName: a.agent?.full_name ?? null,
      counterAmount: a.counter_amount?.toString() ?? null,
      callReference: a.call_reference,
      createdAt: a.created_at,
    })),
    activities: activities.map((a) => ({
      id: a.id,
      type: a.type,
      direction: a.direction,
      disposition: a.disposition,
      body: a.body,
      actorName: a.actor?.full_name ?? null,
      createdAt: a.created_at,
    })),
    listerTask: listerTask
      ? {
          id: listerTask.id,
          trigger: listerTask.trigger,
          attemptCount: listerTask.attempt_count,
          slaDueAt: listerTask.sla_due_at,
          overdue: listerTask.sla_due_at.getTime() < Date.now(),
        }
      : null,
    callAttempts: o.on_behalf_actions.filter((a) => a.action_type === 'ghost_call_attempt').length,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
  };
}
