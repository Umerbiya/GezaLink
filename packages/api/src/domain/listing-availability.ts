/**
 * Listing availability — "is this property still there?" (implementation plan
 * Stage 2, Phase 2.5).
 *
 * ---------------------------------------------------------------------------
 * What this replaces
 * ---------------------------------------------------------------------------
 * `availability.ts#markAvailabilityConfirmed`, `#markAvailabilityUnavailable`
 * and `#logListerCall`. All three were written against a `Lead`: confirming
 * moved the lead to `availability_confirmed`, "unavailable" **archived the lead**
 * with `property_unavailable`, and a dial left an `availability_verified` audit
 * row because there was no activity table to put it in.
 *
 * None of that survives the model, because availability is a fact about the
 * **listing**, not about anyone's case (`requirements.ts` Phase 2.4 note:
 * "availability itself stays a listing fact — `listings.last_verified_at` +
 * `lister_verification_tasks`"). So:
 *
 * | Was | Is |
 * |---|---|
 * | lead → `availability_confirmed` | `listings.last_verified_at = now()`; **no requirement or lead state moves** |
 * | lead → `archived('property_unavailable')` | the **listing** leaves `active`; requirements stay live (§2.9: "the edge case 'property disappears' from the request") |
 * | `availability_verified` audit row per dial | an `activities` `call` row (`listing_id` set), plus a chase attempt where it did not connect |
 *
 * Three consequences worth stating:
 *
 * 1. **Nothing here changes a requirement.** The requirement the advisor was
 *    working may be named (`requirementId`), but only as authorization context
 *    and as the activity's home. The matching shortlist row is *not* touched
 *    either; §2.9's listing-unavailable cascade owns that (shortlist →
 *    `unavailable`, offers rejected, showings cancelled), and it runs from the
 *    listing's lifecycle so a listing closed by *any* path — an owner, a cron,
 *    this — cascades identically. Duplicating a slice of it here would mean two
 *    definitions of "what closing a listing does", which is how the old code got
 *    three.
 * 2. **A dial that reached nobody opens a chase; one that reached somebody does
 *    not.** Unchanged from `logListerCall`, and for the same reason: the first
 *    "no answer" must be distinguishable from never having tried. The chase is
 *    still `createListerVerificationTask`'s one-open-per-listing rule.
 * 3. **The activity needs a customer, so it needs a requirement.** `activities.
 *    customer_id` is NOT NULL. A dial placed on a listing with no requirement in
 *    play (a ghost-ladder chase) is recorded on the chase task alone; there is
 *    no customer's narrative to put it in.
 *
 * Authorization is `lister_task.resolve` (intake in scope, the owning advisor on
 * their requirement, super_admin) — the nearest matrix row, since §2.1 lists no
 * availability action of its own. See `runbook.md` §Phase 2.5.
 */

import { prisma, type CallDisposition, type ListingStatus } from '@Gezalink/database';
import Decimal from 'decimal.js';

import { isCallDisposition, isReached, validateCallLog } from '../call-disposition';
import { createListerVerificationTask } from '../lister-verification-core';
import { logActivity } from './activities';
import { DomainError } from './errors';
import { assertCan, type Actor, type ResourceScope } from './permissions';
import { type Db } from './customers';
import { requirementFacts, requirementScopeOf } from './requirements';

function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx));
}

// ---------------------------------------------------------------------------
// Vocabulary — `availability.ts`'s, unchanged
// ---------------------------------------------------------------------------

export const UNAVAILABLE_REASONS = [
  'already_rented',
  'already_sold',
  'owner_changed_mind',
  'price_changed',
  'temporarily_unavailable',
] as const;

export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

export function isUnavailableReason(v: unknown): v is UnavailableReason {
  return (UNAVAILABLE_REASONS as readonly string[]).includes(v as string);
}

export const UNAVAILABLE_REASON_LABELS: Record<UnavailableReason, string> = {
  already_rented: 'Already rented',
  already_sold: 'Already sold',
  owner_changed_mind: 'Owner changed their mind',
  price_changed: 'Price changed',
  temporarily_unavailable: 'Temporarily unavailable',
};

/**
 * What each reason does to the listing. `rented`/`sold_outside_platform` are the
 * leakage indicators the reports count, so they keep their own statuses;
 * `price_changed` leaves the listing `active` and flags the new price for the
 * owner instead.
 */
export const REASON_TO_LISTING_STATUS: Record<UnavailableReason, ListingStatus | null> = {
  already_rented: 'rented_outside_platform',
  already_sold: 'sold_outside_platform',
  owner_changed_mind: 'unavailable',
  price_changed: null,
  temporarily_unavailable: 'temporarily_closed',
};

/** The statuses a listing can be moved out of by an availability report. */
const REPORTABLE_FROM: readonly ListingStatus[] = ['active', 'under_offer', 'pending_verification'];

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

interface ListingFacts {
  id: string;
  status: ListingStatus;
  price: string;
  cityId: string;
  subCityId: string;
  responderId: string;
}

async function listingFacts(db: Db, listingId: string): Promise<ListingFacts> {
  const row = await db.listing.findUnique({
    where: { id: listingId },
    select: {
      id: true,
      status: true,
      price: true,
      owner_id: true,
      local_broker_id: true,
      deleted_at: true,
      sub_city: { select: { id: true, city_id: true } },
    },
  });
  if (!row || row.deleted_at) throw new DomainError('listing_not_found');
  return {
    id: row.id,
    status: row.status,
    price: row.price.toString(),
    cityId: row.sub_city.city_id,
    subCityId: row.sub_city.id,
    // `coalesce(local_broker_id, owner_id)` — the matrix's `listingResponderId`.
    responderId: row.local_broker_id ?? row.owner_id,
  };
}

/**
 * Authorize an availability write as `lister_task.resolve`.
 *
 * With a requirement, the **requirement** is the scope, so an advisor is judged
 * on whether it is theirs and intake on whether it is in their city. Without
 * one, the scope is the listing's own place — which an advisor, whose cell is
 * "owner of the requirement", can never satisfy: an advisor confirming
 * availability must say which of their briefs it is for.
 *
 * When both are given the requirement must be in the listing's city: an advisor
 * cannot be used to stamp a listing in a city they have no business in by
 * naming one of their own briefs.
 */
async function authorize(
  db: Db,
  actor: Actor,
  listing: ListingFacts,
  requirementId: string | null | undefined,
): Promise<{ customerId: string | null; requirementId: string | null }> {
  if (requirementId) {
    const facts = await requirementFacts(db, requirementId);
    assertCan(actor, 'lister_task.resolve', requirementScopeOf(facts));
    if (facts.cityId !== listing.cityId) {
      throw new DomainError('forbidden', { detail: `requirement ${facts.id} is not in listing ${listing.id}'s city` });
    }
    return { customerId: facts.customerId, requirementId: facts.id };
  }
  const scope: ResourceScope = {
    cityId: listing.cityId,
    subCityId: listing.subCityId,
    listingResponderId: listing.responderId,
  };
  assertCan(actor, 'lister_task.resolve', scope);
  return { customerId: null, requirementId: null };
}

/** Close any open chase on the listing with a terminal outcome. Idempotent. */
async function resolveOpenChase(
  tx: Db,
  listingId: string,
  outcome: 'confirmed_available' | 'confirmed_unavailable',
  note: string,
  actorId: string,
): Promise<number> {
  const res = await tx.listerVerificationTask.updateMany({
    where: { listing_id: listingId, status: 'open' },
    data: { status: 'resolved', outcome, resolution_note: note, resolved_by_id: actorId, resolved_at: new Date() },
  });
  return res.count;
}

// ---------------------------------------------------------------------------
// confirmListingAvailable
// ---------------------------------------------------------------------------

export interface ConfirmAvailabilityResult {
  listingId: string;
  verifiedAt: Date;
  /** Open lister chases closed by this confirmation. */
  chasesResolved: number;
}

/**
 * The lister confirmed the property is still available.
 *
 * Stamps `listings.last_verified_at` and closes any open chase on the listing.
 * It does **not** unlock anything for a requirement — the old
 * `availability_confirmed` lead status was a gate on scheduling, and booking a
 * showing now checks the listing (`showings.ts`, 2.6), not a case flag.
 */
export async function confirmListingAvailable(
  listingId: string,
  actor: Actor,
  opts: { requirementId?: string | null; note?: string | null } = {},
  db?: Db,
): Promise<ConfirmAvailabilityResult> {
  return inTx(db, async (tx) => {
    const listing = await listingFacts(tx, listingId);
    const ctx = await authorize(tx, actor, listing, opts.requirementId);

    const now = new Date();
    await tx.listing.update({ where: { id: listingId }, data: { last_verified_at: now } });
    const chasesResolved = await resolveOpenChase(
      tx,
      listingId,
      'confirmed_available',
      opts.note?.trim() || 'Availability confirmed',
      actor.id,
    );

    if (ctx.requirementId) {
      await logActivity(
        {
          requirementId: ctx.requirementId,
          listingId,
          type: 'note',
          body: opts.note?.trim() || 'Availability confirmed with the lister.',
        },
        actor,
        tx,
      );
    }
    return { listingId, verifiedAt: now, chasesResolved };
  });
}

// ---------------------------------------------------------------------------
// reportListingUnavailable
// ---------------------------------------------------------------------------

export interface ReportUnavailableInput {
  requirementId?: string | null;
  /** Required for `price_changed`. */
  newPrice?: string | null;
  returnDate?: string | null;
  /** Overrides the reason's default listing status. */
  listingStatus?: ListingStatus | null;
}

export interface ReportUnavailableResult {
  listingId: string;
  reason: UnavailableReason;
  /** The status the listing moved to; `null` for `price_changed`, which leaves it active. */
  listingStatus: ListingStatus | null;
  chasesResolved: number;
}

/**
 * The lister said the property is not available.
 *
 * Moves the **listing** (not the requirement) per {@link REASON_TO_LISTING_STATUS}
 * and records an audit row. `price_changed` keeps the listing `active` and flags
 * the reported price for owner review rather than applying it — an agent's phone
 * call is not a price change.
 *
 * The listing must currently be live (`active`, `under_offer` or
 * `pending_verification`): reporting a closed listing "unavailable" would
 * overwrite `rented`/`sold` — a real outcome — with a leakage indicator.
 *
 * §2.9's cascade (shortlist → `unavailable`, open offers rejected, showings
 * cancelled, the advisors told) is deliberately not run here — see the file
 * header. Until Phase 2.9 lands the cascade, the shortlist keeps showing the
 * listing, and `getShortlist` returns `listingStatus` so the UI can say so.
 */
export async function reportListingUnavailable(
  listingId: string,
  reason: UnavailableReason,
  actor: Actor,
  input: ReportUnavailableInput = {},
  db?: Db,
): Promise<ReportUnavailableResult> {
  if (!isUnavailableReason(reason)) {
    throw new DomainError('invalid_input', { detail: `unavailable reason ${String(reason)}` });
  }

  let newPrice: string | null = null;
  if (reason === 'price_changed') {
    if (!input.newPrice?.trim()) throw new DomainError('invalid_input', { detail: 'enter the new price' });
    try {
      const d = new Decimal(input.newPrice.trim());
      if (d.isNegative() || d.isZero()) throw new Error('non-positive');
      newPrice = d.toFixed(2);
    } catch {
      throw new DomainError('invalid_input', { detail: 'enter a valid price' });
    }
  }

  return inTx(db, async (tx) => {
    const listing = await listingFacts(tx, listingId);
    const ctx = await authorize(tx, actor, listing, input.requirementId);

    if (!REPORTABLE_FROM.includes(listing.status)) {
      throw new DomainError('listing_not_active', { detail: `listing ${listing.id} is ${listing.status}` });
    }

    const target = input.listingStatus !== undefined && input.listingStatus !== null
      ? input.listingStatus
      : REASON_TO_LISTING_STATUS[reason];

    if (target) {
      await tx.listing.update({ where: { id: listingId }, data: { status: target } });
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          old_value: { status: listing.status },
          new_value: { status: target, reason, return_date: input.returnDate ?? null },
          note: `Availability check: ${UNAVAILABLE_REASON_LABELS[reason]}`,
        },
      });
    }

    if (reason === 'price_changed') {
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          new_value: { suggested_price: newPrice, listed_price: listing.price },
          note: 'Price change reported during an availability check — flagged for owner review',
        },
      });
    }

    const chasesResolved = await resolveOpenChase(
      tx,
      listingId,
      'confirmed_unavailable',
      UNAVAILABLE_REASON_LABELS[reason],
      actor.id,
    );

    if (ctx.requirementId) {
      await logActivity(
        {
          requirementId: ctx.requirementId,
          listingId,
          type: 'note',
          body:
            `Availability: ${UNAVAILABLE_REASON_LABELS[reason]}` +
            (newPrice ? ` (reported price ${newPrice})` : '') +
            (input.returnDate ? ` — back ${input.returnDate}` : ''),
        },
        actor,
        tx,
      );
    }

    return { listingId, reason, listingStatus: target, chasesResolved };
  });
}

// ---------------------------------------------------------------------------
// logListerCall
// ---------------------------------------------------------------------------

export interface LogListerCallResult {
  /** The activity filed; `null` when there is no requirement to hang it off. */
  activityId: string | null;
  /** The chase this dial was counted on; `null` when the lister was reached. */
  taskId: string | null;
  attemptCount: number | null;
}

/**
 * Record the availability call the agent just placed to the lister.
 *
 * Every dial is recorded; only a dial that **did not connect** escalates:
 *
 * - `connected` — an activity, nothing else. The agent spoke to the lister, and
 *   `confirmListingAvailable` / `reportListingUnavailable` are the outcome.
 * - anything else — an activity, plus the chase is opened (or reused — one open
 *   chase per listing) and the attempt counted on it.
 *
 * The call rules are `call-disposition.ts#validateCallLog`'s, unchanged: a
 * connected call needs a sentence, the others do not.
 */
export async function logListerCall(
  listingId: string,
  requirementId: string | null | undefined,
  disposition: unknown,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<LogListerCallResult> {
  const call = validateCallLog({ disposition, note });
  if (!call.ok) {
    throw new DomainError(isCallDisposition(disposition) ? 'note_required' : 'invalid_input', { detail: call.message });
  }
  const dispositionValue: CallDisposition = call.disposition;

  return inTx(db, async (tx) => {
    const listing = await listingFacts(tx, listingId);
    const ctx = await authorize(tx, actor, listing, requirementId);

    let taskId: string | null = null;
    let attemptCount: number | null = null;

    if (!isReached(dispositionValue)) {
      const { id } = await createListerVerificationTask(tx, {
        listingId,
        trigger: 'availability_check',
        requirementId: ctx.requirementId,
      });
      const updated = await tx.listerVerificationTask.update({
        where: { id },
        data: { attempt_count: { increment: 1 } },
        select: { attempt_count: true },
      });
      taskId = id;
      attemptCount = updated.attempt_count;
    }

    let activityId: string | null = null;
    if (ctx.requirementId) {
      const row = await logActivity(
        {
          requirementId: ctx.requirementId,
          listingId,
          type: 'call',
          direction: 'outbound',
          disposition: dispositionValue,
          body: note,
        },
        actor,
        tx,
      );
      activityId = row.id;
    }

    return { activityId, taskId, attemptCount };
  });
}
