/**
 * `billing` — the entitlement seam the listing lifecycle calls (S3.1).
 *
 * **These are stubs.** Stage 4 (S4.3) replaces the bodies with first-in-first-out consumption of real `entitlements` rows, and
 * nothing in `modules/listings` changes when it does: the listing code only ever asks for a slot and is handed one
 * (decision D8 and master plan §6, "entitlements are the single gate").
 *
 * Until then `billing.enforce` is false (`isBillingEnforced()` in `modules/admin/flags.ts`), the free launch window, and
 * every submission is handed a `grant` slot of the default duration. There are no tables behind this yet, so a stub that
 * always succeeds cannot leave a listing without its slot, and `submitListing` never reaches `pending_payment` today.
 *
 * Called only from `modules/listings` after that module has authorized the actor, so none of these asserts a matrix key of
 * its own; the real versions (S4.3) will, because they will read and write tables.
 */

import type { Tx } from '../../core/tx';

/** How long a free-window slot lasts. S4.1's catalog replaces it with the duration the buyer chose (30 / 60 / 90 days). */
export const DEFAULT_SLOT_DAYS = 30;

export type ListingSlotSource = 'order' | 'subscription' | 'grant' | 'migration' | 'credit';

/** What a listing carries once a slot is attached: where it came from and how long it keeps the listing live. */
export interface ListingSlot {
  source: ListingSlotSource;
  durationDays: number;
}

/** The listing facts an entitlement match needs (category and purpose pick the slot, spec monetization §3). */
export interface SlotListing {
  id: string;
  owner_id: string;
  purpose: 'sale' | 'rent';
}

/**
 * Takes one listing slot for `listing`. STUB: always mints a `grant` slot.
 * The real one throws `listing_slot_unavailable` when there is none and the caller then opens an order.
 */
export async function consumeListingSlot(_tx: Tx, _listing: SlotListing): Promise<ListingSlot> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan.
  return { source: 'grant', durationDays: DEFAULT_SLOT_DAYS };
}

/** The slot already attached to `listingId` (read at approval, to set `expires_at`). STUB: the default grant. */
export async function attachedListingSlot(_tx: Tx, _listingId: string): Promise<ListingSlot> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan.
  return { source: 'grant', durationDays: DEFAULT_SLOT_DAYS };
}

/**
 * Hands the slot of a rejected listing back as a credit entitlement (decision Q3: credit, not cash). STUB: nothing to
 * hand back, because the free-window slot was never a stock row.
 */
export async function returnListingSlot(_tx: Tx, _listing: SlotListing): Promise<{ credited: boolean }> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan.
  return { credited: false };
}

/**
 * Does `profileId` hold an active subscription (Pro or Agency, decision D9)? Read by the auto-publish rule (spec
 * `listing-lifecycle.md` §2). STUB: there is no `subscriptions` table before S4.6, so nobody does, and auto-publish today
 * rests on the trust badges alone.
 */
export async function hasActiveSubscription(_tx: Tx, _profileId: string): Promise<boolean> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan.
  return false;
}
