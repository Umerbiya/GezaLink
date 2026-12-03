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
 * | pending_payment | draft | lister | `cancelSubmission` | listing.submit |
 * | pending_payment | pending_review | system | `onOrderConfirmed` | (the payment confirmation's own key) |
 * | pending_review | active | moderator | `approveListing` | listing.approve |
 * | pending_review | rejected | moderator | `rejectListing` | listing.reject |
 * | active | paused | lister | `pauseListing` | listing.pause |
 * | paused | active | lister | `resumeListing` | listing.resume |
 * | active | under_offer | system | `markUnderOffer` (the door S5.2's `acceptOffer` calls) | (the offer's own key) |
 * | under_offer | active | lister | `reopenListing` | listing.reopen |
 * | active, under_offer | rented, sold | lister | `markClosed` | listing.mark_rented_sold |
 * | active, paused, under_offer | expired | cron | `transitionListings` in `listing-transition.ts` (service role) | — |
 * | expired | pending_payment, pending_review, active | lister | `renewListing` | listing.renew |
 * | any non-terminal | removed | moderator | `removeListing` | listing.remove |
 * | any non-terminal | archived | lister | `archiveListing` | listing.archive |
 *
 * Side effects owned by later phases are marked `SEAM` below (offers S5.2, orders S4.x; the moderator notices are S3.3, done): the door
 * is where they will be called, so they do not have to be found again.
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import * as billing from '../billing';
import type { NotificationKey } from '../notifications';
import { reviewInPending, type CheckSummary, type ReviewOutcome } from './checks';
import {
  contentUnchangedSinceReview,
  countPhotos,
  findListing,
  findPendingRevision,
  hasVerifiedPhone,
  type ListingRecord,
} from './queries';
import {
  expiryFrom,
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
}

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
  opts: { trigger: 'submit' | 'resubmit' | 'renew'; slotDays: number },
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
  if (!(await hasVerifiedPhone(tx, profileId))) throw new DomainError('phone_not_verified');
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
 * minted on the spot. With billing on and none in stock it is `listing_slot_unavailable` until S4.4 opens an order instead.
 *
 * Once the listing is in review the six automated checks run and are recorded, and a lister who clears the auto-publish rule
 * (`checks/eligibility.ts`) goes straight to `active` (S3.2). A resubmission after a rejection is checked again.
 *
 * SEAM (S4.4): when billing enforces and there is no slot, the door opens an order and moves to `pending_payment` instead.
 */
export async function submitListing(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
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

  const slot = await billing.consumeListingSlot(tx, slotListing(rec));
  const entered = await move(tx, rec, 'pending_review');
  return review(tx, entered, { trigger: rec.status === 'rejected' ? 'resubmit' : 'submit', slotDays: slot.durationDays });
}

/** pending_payment -> draft. The open order is cancelled by billing (S4.2) when it exists. */
export async function cancelSubmission(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.submit', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['pending_payment']);
  // SEAM (S4.2): cancel the open order for this listing.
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
 * SEAM (S5.2): open offers are declined and the chats are closed for new offers (they stay readable).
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
 * SEAM (S5.2): the accepted offer becomes `rescinded`.
 */
export async function reopenListing(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.reopen', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['under_offer']);
  return move(tx, rec, 'active');
}

/**
 * expired -> active | pending_review. Same as submit (phone, slot), except that content the moderator already approved is not
 * reviewed again: an unchanged listing goes straight back to `active` with a fresh `expires_at`; an edited one waits in
 * `pending_review` and is dated when it is approved. "Content" is what `_listing_content_hash` hashes (text, type, purpose,
 * location; not the price, not the photos).
 *
 * SEAM (S4.4): with billing enforcing and no slot left, an order and `pending_payment`.
 */
export async function renewListing(tx: Tx, actor: Actor, input: { id: string }): Promise<DoorResult> {
  const rec = await load(tx, input.id);
  assertCan(actor, 'listing.renew', { listingOwnerId: rec.owner_id });
  requireFrom(rec, ['expired']);
  await requireVerifiedPhone(tx, rec.owner_id);

  const slot = await billing.consumeListingSlot(tx, slotListing(rec));
  if (await contentUnchangedSinceReview(tx, rec.id)) {
    return move(tx, rec, 'active', { expiresAt: expiryFrom(new Date(), slot.durationDays) });
  }
  const entered = await move(tx, rec, 'pending_review');
  return review(tx, entered, { trigger: 'renew', slotDays: slot.durationDays });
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
  const result = await move(tx, rec, 'active', { expiresAt: expiryFrom(new Date(), slot.durationDays) });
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
 * pending_payment -> pending_review, once Finance confirms the order. S4.2's `fulfilOrder` calls it.
 *
 * SEAM (S4.4): decision D14 puts the fee first and the automated checks after it, so for a listing that went through
 * `pending_payment` the checks and the auto-publish decision (`reviewInPending`) belong here, not at submit. They are not
 * called yet because `submitListing` cannot reach `pending_payment` today. `_record_listing_check_run` admits the lister
 * and staff only, so S4.4 decides who runs them (finance is not one of them).
 */
export async function onOrderConfirmed(tx: Tx, input: { id: string }): Promise<DoorResult> {
  // permissions: n/a — system door; billing authorizes payment.confirm before it gets here.
  const rec = await load(tx, input.id);
  requireFrom(rec, ['pending_payment']);
  return move(tx, rec, 'pending_review');
}

/**
 * active -> under_offer, in the same transaction that accepts the offer (S5.2's `acceptOffer`), which also declines the rivals.
 */
export async function markUnderOffer(tx: Tx, input: { id: string }): Promise<DoorResult> {
  // permissions: n/a — system door; engagement authorizes offer.accept before it gets here.
  const rec = await load(tx, input.id);
  requireFrom(rec, ['active']);
  return move(tx, rec, 'under_offer');
}
