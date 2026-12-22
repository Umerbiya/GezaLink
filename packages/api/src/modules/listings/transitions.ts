/**
 * `listings` — the status doors (spec `listing-lifecycle.md` §1, "Transition table").
 *
 * One function per door. Each one, in this order: loads the listing (row security hides what the caller may not see, so a
 * stranger's id is `not_found`, not `forbidden`), asks the matrix (`assertCan` with the listing's lister, which is also how
 * staff are kept off their own rows), checks the state precondition (`invalid_status`), applies the door's own rules, and
 * moves the status through `_move_listing`, the one SQL function `authenticated` can run that sets the guard's
 * `gezalink.transition` flag. The guard trigger (`fn_guard_status_transition`, entity `listing`, `enforce`) then checks the edge
 * against `workflow_transitions`, so an edge missing from the spec fails there even if a door here is wrong. The side effects
 * on the row (`published_at`, `ranked_at`, `expires_at`, `rejection_reason`, ...) are written by the same SQL statement as
 * the status, never by this file, because `authenticated` has no grant on those columns.
 *
 * | From | To | Actor | Door here | Matrix key |
 * |---|---|---|---|---|
 * | draft, rejected | pending_review | lister | `submitListing` (resubmit is the same door) | listing.submit |
 * | draft, rejected | pending_payment | lister | `submitListing`, once billing enforces and no slot is left (S4.4) | listing.submit |
 * | pending_payment | draft | lister | `cancelSubmission` (cancels the order that was waiting) | listing.submit |
 * | pending_payment | pending_review | system | the SQL of Finance's confirmation (`_attach_order_listings`); `onOrderConfirmed` is the job that reviews it | (the payment confirmation's own key) |
 * | pending_review | active | moderator | `approveListing` | listing.approve |
 * | pending_review | rejected | moderator | `rejectListing` | listing.reject |
 * | active | paused | lister | `pauseListing` | listing.pause |
 * | paused | active | lister | `resumeListing` | listing.resume |
 * | active | under_offer | system | `markUnderOffer`; in production the SQL `_accept_offer` makes the same move inside the accepting transaction (S5.2) | (the offer's own key) |
 * | under_offer | active | lister | `reopenListing` | listing.reopen |
 * | active, under_offer | rented, sold | lister | `markClosed` | listing.mark_rented_sold |
 * | active, paused, under_offer | expired | cron | `transitionListings` in `listing-transition.ts` (service role) | — |
 * | expired | pending_payment, pending_review, active | lister | `renewListing` (no slot left: an order and `pending_payment`, S4.4) | listing.renew |
 * | any non-terminal | removed | moderator | `removeListing` | listing.remove |
 * | any non-terminal | archived | lister | `archiveListing` | listing.archive |
 *
 * Side effects owned by later phases are marked `SEAM` below (the moderator notices are S3.3, the posting fee S4.4 and the offers S5.2, all
 * done): the door is where they will be called, so they do not have to be found again.
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import * as billing from '../billing';
import type { NotificationKey } from '../notifications';
import type { OrderView } from '../billing';
import { reviewInPending, type CheckSummary, type ReviewOutcome } from './checks';
import {
  contentUnchangedSinceReview,
  countPhotos,
  findListing,
  findPendingRevision,
  hasVerifiedContact,
  type ListingRecord,
} from './queries';
import {
  slotExpiry,
  formatRejection,
  missingForSubmit,
  outcomeFor,
  REJECTION_REASONS,
  type CloseOutcome,
  type ListingStatus,
} from './rules';

/** What a door returns: where the listing is now. */
export interface DoorResult {
  id: string;
  status: ListingStatus;
  published_at: string | null;
  expires_at: string | null;
  /** Set by the doors that put a listing into review (submit, resubmit, renew): the automated checks (S3.2). */
  auto_published?: boolean;
  checks?: CheckSummary;
  /** Set by the doors that open a posting-fee order (submit, resubmit, renew with no slot left, S4.4): what the lister now has to pay. */
  order?: OrderSummary;
}

/** The part of an order the lister needs to carry on to the payment screen. */
export interface OrderSummary {
  id: string;
  reference: string;
  status: OrderView['status'];
  total: string;
  currency: string;
  expires_at: string;
}

export const summarizeOrder = (o: OrderView): OrderSummary => ({
  id: o.id,
  reference: o.reference,
  status: o.status,
  total: o.total,
  currency: o.currency,
  expires_at: o.expires_at,
});

// ---------------------------------------------------------------------------------------------
// Shared steps
// ---------------------------------------------------------------------------------------------

async function load(tx: Tx, id: string): Promise<ListingRecord> {
  const rec = await findListing(tx, id);
  if (!rec || rec.deleted_at) throw new DomainError('not_found');
  return rec;
}

function requireFrom(rec: ListingRecord, allowed: readonly ListingStatus[]): void {
  if (!allowed.includes(rec.status as ListingStatus)) throw new DomainError('invalid_status');
}

/**
 * Moves the status through the door. `false` means the row was no longer at `from` (a concurrent writer got there first),
 * which is a state conflict like any other.
 */
async function move(
  tx: Tx,
  rec: ListingRecord,
  to: ListingStatus,
  opts: { expiresAt?: Date | null; reason?: string | null } = {},
): Promise<DoorResult> {
  const rows = await tx.$queryRaw<{ moved: boolean }[]>`
    SELECT public._move_listing(${rec.id}::uuid, ${to}::"ListingStatus", ${rec.status}::"ListingStatus",
                                ${opts.expiresAt ?? null}::timestamptz, ${opts.reason ?? null}::text) AS moved`;
  if (rows[0]?.moved !== true) throw new DomainError('invalid_status');
  const after = await findListing(tx, rec.id);
  // A moderator who just removed or rejected still reads the row; a lister who archived it has lost sight of it
  // (soft-deleted rows are hidden), so fall back to what the door was told.
  return {
    id: rec.id,
    status: (after?.status as ListingStatus | undefined) ?? to,
    published_at: after?.published_at?.toISOString() ?? null,
    expires_at: after?.expires_at?.toISOString() ?? null,
  };
}

/**
 * The automated checks and the auto-publish decision of a listing that has just entered `pending_review` (S3.2). The listing may
 * be `active` when this returns, so the result is read again.
 */
async function review(
  tx: Tx,
  entered: DoorResult,
  opts: { trigger: 'submit' | 'resubmit' | 'renew'; slotDays: number; expiresAt?: Date },
): Promise<DoorResult> {
  const outcome: ReviewOutcome = await reviewInPending(tx, entered.id, opts);
  const after = outcome.auto_published ? await findListing(tx, entered.id) : null;
  return {
    id: entered.id,
    status: (after?.status as ListingStatus | undefined) ?? entered.status,
    published_at: after?.published_at?.toISOString() ?? entered.published_at,
    expires_at: after?.expires_at?.toISOString() ?? entered.expires_at,
    auto_published: outcome.auto_published,
    checks: outcome.run.summary,
  };
}

/** A pending edit cannot outlive the listing it edits, or the state it was proposed against. */
async function withdrawPendingRevision(tx: Tx, listingId: string, why: string): Promise<void> {
  const pending = await findPendingRevision(tx, listingId);
  if (!pending) return;
  await tx.$queryRaw`
    SELECT public._move_revision(${pending.id}::uuid, 'withdrawn'::"ListingRevisionStatus", 'pending'::"ListingRevisionStatus",
                                 ${why}::text, NULL::text)`;
}

/**
 * Tells the lister about a moderator's decision (`notifications` templates `listing.approved` / `rejected` / `removed`). It queues
 * a `notification.send` job through `_enqueue_listing_notification`, in the transaction of the decision, so the lister is told
 * if and only if the decision committed; `apps/api` renders it in the lister's language and delivers it.
 */
async function notifyLister(tx: Tx, id: string, key: NotificationKey, vars: Record<string, unknown>): Promise<void> {
  await tx.$queryRaw`SELECT public._enqueue_listing_notification(${id}::uuid, ${key}::text, ${JSON.stringify(vars)}::jsonb)`;
}

async function requireVerifiedPhone(tx: Tx, profileId: string): Promise<void> {
  if (!(await hasVerifiedContact(tx, profileId))) throw new DomainError('phone_not_verified');
}

const slotListing = (rec: ListingRecord): billing.SlotListing => ({
  id: rec.id,
  owner_id: rec.owner_id,
  purpose: rec.purpose,
});

const NON_TERMINAL: readonly ListingStatus[] = [
  'draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer', 'expired', 'rejected',
];

// ---------------------------------------------------------------------------------------------
// Lister doors
// ---------------------------------------------------------------------------------------------

/**
 * draft | rejected -> pending_review. Requires a verified phone and the submit content rules (spec §2 `required-fields`).
 * Takes a listing slot from billing (S4.3): the oldest usable stock, or, while `billing_enforce` is off, a free-window `grant` slot
 * minted on the spot.
 *
 * With billing on and nothing in stock (S4.4) the listing is not refused: an order for the chosen `duration_days` is opened and the
 * listing waits in `pending_payment` (`awaitPayment`). Finance's confirmation does the rest, in the same transaction
 * (`_attach_order_listings`: slot attached, status `pending_review`), and a `listing.review` job runs the automated checks
 * (`onOrderConfirmed`), so the fee comes first and the checks after it (decision D14).
 *
 * Once the listing is in review the six automated checks run and are recorded, and a lister who clears the auto-publish rule
 * (`checks/eligibility.ts`) goes straight to `active` (S3.2). A resubmission after a rejection is checked again.
 */
export async function submitListing(tx: Tx, actor: Actor, input: { id: string; duration_days?: number | null }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.submit', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['draft', 'rejected']);
  await requireVerifiedPhone(tx, rec.owner_id);

  const missing = missingForSubmit({
    title: rec.title,
    price: rec.price.toString(),
    description: rec.description,
    photoCount: await countPhotos(tx, rec.id),
  });
  if (missing.length > 0) throw new DomainError('incomplete_listing', { data: { missing } });

  const trigger = rec.status === 'rejected' ? 'resubmit' : 'submit';
  const slot = await takeSlot(tx, rec);
  if (slot === 'needs_payment') return awaitPayment(tx, actor, rec, input.duration_days, trigger);
  const entered = await move(tx, rec, 'pending_review');
  return review(tx, entered, { trigger, slotDays: slot.durationDays, expiresAt: slotExpiry(slot, new Date()) });
}

/**
 * The slot for this listing, or `'needs_payment'` when billing enforces and nothing is in stock (S4.3 raises
 * `listing_slot_unavailable` for that, inside a savepoint, so the transaction is still usable).
 */
async function takeSlot(tx: Tx, rec: ListingRecord): Promise<billing.ListingSlot | 'needs_payment'> {
  try {
    return await billing.consumeListingSlot(tx, slotListing(rec));
  } catch (e) {
    if (e instanceof DomainError && e.code === 'listing_slot_unavailable') return 'needs_payment';
    throw e;
  }
}

/**
 * draft | rejected | expired -> pending_payment, with the order the lister pays. The order is for one posting-fee line of the chosen
 * duration, targeting this listing (`billing.openPostingOrder`); `duration_days` is required here because there is no slot to take
 * a duration from (`duration_required`).
 */
async function awaitPayment(
  tx: Tx,
  actor: Actor,
  rec: ListingRecord,
  durationDays: number | null | undefined,
  trigger: 'submit' | 'resubmit' | 'renew',
): Promise<DoorResult> {
  if (!rec.category) throw new DomainError('posting_fee_unavailable');
  const order = await billing.openPostingOrder(tx, actor, {
    listing: { id: rec.id, category: rec.category, purpose: rec.purpose },
    duration_days: durationDays,
    trigger,
  });
  const moved = await move(tx, rec, 'pending_payment');
  return { ...moved, order: summarizeOrder(order) };
}

/**
 * pending_payment -> draft. The order that was waiting is cancelled with it (`_move_order` puts the listing back to draft in the
 * same statement). Once the lister has uploaded a receipt the order is Finance's to decide, so it is `payment_under_review` until
 * they do (a rejected one can be walked away from; the money, if it ever arrives, becomes stock).
 */
export async function cancelSubmission(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.submit', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['pending_payment']);
  const open = await billing.findOpenListingOrder(tx, rec.id);
  if (open?.status === 'payment_submitted') throw new DomainError('payment_under_review');
  if (open?.status === 'awaiting_payment') {
    await billing.cancelOrder(tx, actor, { order_id: open.id });
    const after = await findListing(tx, rec.id);
    return {
      id: rec.id,
      status: (after?.status as ListingStatus | undefined) ?? 'draft',
      published_at: after?.published_at?.toISOString() ?? null,
      expires_at: after?.expires_at?.toISOString() ?? null,
    };
  }
  return move(tx, rec, 'draft');
}

/** active -> paused. The slot clock keeps running. */
export async function pauseListing(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.pause', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['active']);
  return move(tx, rec, 'paused');
}

/** paused -> active. Refused once the slot has run out (the expiry cron has not marked it yet). */
export async function resumeListing(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.resume', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['paused']);
  if (rec.expires_at && rec.expires_at.getTime() <= Date.now()) throw new DomainError('invalid_status');
  return move(tx, rec, 'active');
}

/**
 * active | under_offer -> rented | sold. A rent listing closes as `rented` and a sale listing as `sold`.
 *
 * Open offers are declined by the trigger `fn_offers_follow_listing` in the same transaction (S5.2); the accepted offer stays as the record, and
 * the threads close for new messages (they stay readable) through `_conversation_sync`.
 */
export async function markClosed(
  tx: Tx,
  actor: Actor,
  input: { id: string; outcome: CloseOutcome },
): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.mark_rented_sold', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['active', 'under_offer']);
  if (input.outcome !== outcomeFor(rec.purpose)) throw new DomainError('invalid_outcome');
  const result = await move(tx, rec, input.outcome);
  await withdrawPendingRevision(tx, rec.id, 'listing_closed');
  return result;
}

/**
 * under_offer -> active (the accepted offer fell through).
 *
 * The accepted offer becomes `rescinded` in the same transaction (trigger `fn_offers_follow_listing`, S5.2).
 */
export async function reopenListing(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.reopen', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['under_offer']);
  return move(tx, rec, 'active');
}

/**
 * expired -> active | pending_review | pending_payment. Same as submit (phone, slot), except that content the moderator already
 * approved is not reviewed again: an unchanged listing goes straight back to `active` with a fresh `expires_at`; an edited one waits in
 * `pending_review` and is dated when it is approved. "Content" is what `_listing_content_hash` hashes (text, type, purpose,
 * location; not the price, not the photos).
 *
 * A renewal takes a NEW slot (the old one ran out with the listing). With billing enforcing and none in stock it opens an order for
 * `duration_days` and the listing waits in `pending_payment` like a first submit does (S4.4); confirmation puts it in review, and
 * `onOrderConfirmed` publishes it straight away when the content is unchanged.
 */
export async function renewListing(tx: Tx, actor: Actor, input: { id: string; duration_days?: number | null }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.renew', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['expired']);
  await requireVerifiedPhone(tx, rec.owner_id);

  const slot = await takeSlot(tx, rec);
  if (slot === 'needs_payment') return awaitPayment(tx, actor, rec, input.duration_days, 'renew');
  if (await contentUnchangedSinceReview(tx, rec.id)) {
    return move(tx, rec, 'active', { expiresAt: slotExpiry(slot, new Date()) });
  }
  const entered = await move(tx, rec, 'pending_review');
  return review(tx, entered, { trigger: 'renew', slotDays: slot.durationDays, expiresAt: slotExpiry(slot, new Date()) });
}

/** Any non-terminal -> archived: the lister deletes it. The listing disappears from the lister's own list too. */
export async function archiveListing(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.archive', { listingOwnerId: rec.owner_id });
  requireFrom(rec, NON_TERMINAL);
  await withdrawPendingRevision(tx, rec.id, 'listing_archived');
  return move(tx, rec, 'archived');
}

// ---------------------------------------------------------------------------------------------
// Moderator doors
// ---------------------------------------------------------------------------------------------

/**
 * pending_review -> active. `published_at` (first publish only), `ranked_at` and `expires_at = now + slot duration` are set by
 * the door statement. The audit row `listing_approved` is written by it too.
 *
 * Auto-publish (S3.2) is not this door: it is `_auto_publish_listing`, called from `checks/review.ts`, so a moderator's
 * approval and the system's stay distinguishable in the audit log (`listing_approved` / `listing_auto_published`).
 *
 * The lister is notified (`listing.approved`, S3.3).
 */
export async function approveListing(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.approve', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['pending_review']);
  const slot = await billing.attachedListingSlot(tx, rec.id);
  const result = await move(tx, rec, 'active', { expiresAt: slotExpiry(slot, new Date()) });
  await notifyLister(tx, rec.id, 'listing.approved', {});
  return result;
}

/**
 * pending_review -> rejected, with a reason code (spec §2) and an optional note (required for `other`). The slot goes back to
 * the lister as a credit (decision Q3), and a resubmission uses it.
 *
 * The lister is notified (`listing.rejected`, S3.3) with the reason, the note and a link to fix the listing.
 */
export async function rejectListing(
  tx: Tx,
  actor: Actor,
  input: { id: string; reason_code: string; note?: string | null },
): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.reject', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['pending_review']);
  if (!(REJECTION_REASONS as readonly string[]).includes(input.reason_code)) throw new DomainError('invalid_reason');
  if (input.reason_code === 'other' && !input.note?.trim()) throw new DomainError('reason_required');
  const result = await move(tx, rec, 'rejected', { reason: formatRejection(input.reason_code, input.note) });
  await billing.release(tx, { listingId: rec.id, reason: 'listing_rejected' });
  await notifyLister(tx, rec.id, 'listing.rejected', { reason_code: input.reason_code, note: input.note?.trim() || null });
  return result;
}

/**
 * Any non-terminal -> removed (a take-down). The slot is not refunded, and a pending edit is withdrawn. The reason is
 * required: it is shown to the lister and written to the audit log (`listing_removed`).
 *
 * The lister is notified (`listing.removed`, S3.3) with the reason.
 */
export async function removeListing(
  tx: Tx,
  actor: Actor,
  input: { id: string; reason: string },
): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.remove', { listingOwnerId: rec.owner_id });
  requireFrom(rec, NON_TERMINAL);
  const reason = input.reason?.trim();
  if (!reason) throw new DomainError('reason_required');
  await withdrawPendingRevision(tx, rec.id, 'listing_removed');
  const result = await move(tx, rec, 'removed', { reason });
  await notifyLister(tx, rec.id, 'listing.removed', { reason });
  return result;
}

// ---------------------------------------------------------------------------------------------
// System doors
//
// Called by another module's service, which has already authorized its own action (payment.confirm, offer.accept). They take
// no actor of their own: the SQL door still requires a signed-in caller and the row's lister or staff.
// ---------------------------------------------------------------------------------------------

/**
 * The second half of `pending_payment -> pending_review` (S4.4). The first half is SQL, in the transaction of Finance's confirmation
 * (`_attach_order_listings`): the slot the order bought is claimed for the listing, the status moves, and a `listing.review` job is
 * queued. This is what that job runs, as the lister (the automated checks' own door admits the lister and staff, not Finance): the
 * checks and the auto-publish decision, which decision D14 puts after the fee, and, for a renewal whose content a moderator already
 * approved, the straight-to-`active` that `renewListing` gives a free renewal.
 *
 * Idempotent: a listing that is no longer in `pending_review` (a moderator got there first, or the job is a retry that had already
 * succeeded) is returned as it is, so a retried job never reviews twice.
 */
export async function onOrderConfirmed(
  tx: Tx,
  input: { id: string; trigger?: 'submit' | 'resubmit' | 'renew' },
): Promise<DoorResult> {
  // permissions: n/a — system door, run by the `listing.review` job as the listing's lister; Finance's confirmation was authorized as payment.confirm before it queued the job.
  const rec = await load(tx, input.id);
  const current: DoorResult = {
    id: rec.id,
    status: rec.status as ListingStatus,
    published_at: rec.published_at?.toISOString() ?? null,
    expires_at: rec.expires_at?.toISOString() ?? null,
  };
  if (rec.status !== 'pending_review') return current;

  const trigger = input.trigger ?? 'submit';
  const slot = await billing.attachedListingSlot(tx, rec.id);
  if (trigger === 'renew' && (await contentUnchangedSinceReview(tx, rec.id))) {
    const rows = await tx.$queryRaw<{ published: boolean }[]>`
      SELECT public._publish_renewed_listing(${rec.id}::uuid, ${slotExpiry(slot, new Date())}::timestamptz) AS published`;
    if (rows[0]?.published === true) {
      const after = await findListing(tx, rec.id);
      return {
        id: rec.id,
        status: (after?.status as ListingStatus | undefined) ?? 'active',
        published_at: after?.published_at?.toISOString() ?? current.published_at,
        expires_at: after?.expires_at?.toISOString() ?? null,
      };
    }
  }
  return review(tx, current, { trigger, slotDays: slot.durationDays, expiresAt: slotExpiry(slot, new Date()) });
}

/**
 * active -> under_offer. The accepting transaction (S5.2's SQL `_accept_offer`) makes this move itself through `_transition_listing`: the
 * SEEKER may accept a counter, and `_move_listing` is the lister's door, so the move cannot go through here. This door stays for a system
 * caller that has authorized the offer elsewhere.
 */
export async function markUnderOffer(tx: Tx, input: { id: string }): Promise<DoorResult> {
  // permissions: n/a — system door; engagement authorizes offer.accept before it gets here.
  const rec = await load(tx, input.id);
  requireFrom(rec, ['active']);
  return move(tx, rec, 'under_offer');
}
