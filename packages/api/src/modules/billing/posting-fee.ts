/**
 * `billing` — the posting fee in the listing flow (S4.4, spec monetization §1 to §3, listing-lifecycle §1).
 *
 * Three things the listing doors and the wizard's step 7 need from billing, none of which is the listing's business:
 *
 * - `previewListingSlot`  what the next submit of a listing would spend, without spending it (`_peek_listing_slot`), and what the
 *                         lister would pay when nothing is in stock. It is the same pick `consumeListingSlot` makes, by
 *                         construction (both read `_next_entitlement`).
 * - `postingFeeOptions`   the price of each duration (30, 60, 90 days) for a listing's category and purpose, VAT-inclusive, from the
 *                         public price sheet. A product that is switched off or has no price in force (decision Q1) is not an option.
 * - `openPostingOrder`    the order for one option, targeting the listing, through the same `checkout` every other purchase uses.
 *
 * The listing's side (`pending_payment`, and back to `pending_review` when Finance confirms) is in `modules/listings`; the confirm
 * half runs in SQL, in the transaction of the confirmation (`_attach_order_listings`).
 *
 * Refusals: `posting_fee_unavailable` (no active, priced product for the listing), `duration_required`, `invalid_duration`, plus
 * what `checkout` raises.
 */

import { DomainError } from '../../core/errors';
import type { Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { getPriceSheet, quote, type PriceCategory } from './catalog';
import type { ListingSlotSource } from './entitlements';
import { assertBillingOpen, isBillingOpen } from './flag-gate';
import { checkout, lockAndFindOpenOrder, type OrderView } from './orders';

export type PostingTrigger = 'submit' | 'resubmit' | 'renew';

/** What a listing needs to be priced and slotted: the two columns the catalog and the stock both match on. */
export interface PostingListing {
  id: string;
  category: PriceCategory;
  purpose: 'rent' | 'sale';
}

export interface PostingFeeOption {
  product_id: string;
  price_id: string;
  duration_days: number;
  name_en: string;
  name_am: string;
  currency: 'ETB';
  /** What the lister pays, VAT included. */
  total: string;
  /** The part of `total` that is VAT, at the rate in force. */
  vat_amount: string;
  subtotal: string;
}

/** How the next submit of a listing would go. */
export type SlotPreview =
  /** Stock covers it: `source` says whose (credit, migration, grant, subscription, order). */
  | { mode: 'slot'; source: ListingSlotSource; duration_days: number; entitlement_id: string }
  /** `billing_enforce` is off and nothing is in stock: a free-window slot is minted on the spot. */
  | { mode: 'free_window'; duration_days: number }
  /** Billing enforces and nothing is in stock: the lister picks a duration and pays. */
  | { mode: 'payment' };

/** The preview, plus what the lister pays if it is `payment`. */
export interface PostingPlan {
  preview: SlotPreview;
  options: PostingFeeOption[];
}

export const POSTING_DURATIONS = [30, 60, 90] as const;

export async function previewListingSlot(tx: Tx, listingId: string): Promise<SlotPreview> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan; the SQL function checks the caller owns the listing (or is staff).
  const rows = await tx.$queryRaw<{ entitlement_id: string; source: ListingSlotSource; duration_days: number }[]>`
    SELECT entitlement_id, source, duration_days FROM public._peek_listing_slot(${listingId}::uuid)`;
  const row = rows[0];
  if (row) return { mode: 'slot', source: row.source, duration_days: row.duration_days, entitlement_id: row.entitlement_id };
  const cfg = await tx.$queryRaw<{ enforce: number; days: number }[]>`
    SELECT public._cfg('billing_enforce')::integer AS enforce, public._cfg('free_window_duration_days')::integer AS days`;
  if ((cfg[0]?.enforce ?? 0) === 0) return { mode: 'free_window', duration_days: cfg[0]?.days ?? 30 };
  return { mode: 'payment' };
}

export async function postingFeeOptions(tx: Tx, listing: Pick<PostingListing, 'category' | 'purpose'>): Promise<PostingFeeOption[]> {
  // permissions: n/a — the price list is public by design (`getPriceSheet`); this only narrows it to one listing's category and purpose.
  const sheet = await getPriceSheet(tx, null);
  const items = sheet.items
    .filter((i) => i.kind === 'posting_fee' && i.category === listing.category && i.purpose === listing.purpose && i.duration_days)
    .sort((a, b) => (a.duration_days ?? 0) - (b.duration_days ?? 0));
  const out: PostingFeeOption[] = [];
  for (const i of items) {
    const q = await quote(tx, null, { items: [{ product_id: i.product_id, quantity: 1 }] });
    out.push({
      product_id: i.product_id,
      price_id: i.price_id,
      duration_days: i.duration_days!,
      name_en: i.name_en,
      name_am: i.name_am,
      currency: 'ETB',
      total: q.total,
      vat_amount: q.vat_amount,
      subtotal: q.subtotal,
    });
  }
  return out;
}

/** The preview and, when the lister would have to pay, the price of each duration (none while `v2_billing` is off for them). */
export async function postingPlan(tx: Tx, actor: Actor, listing: PostingListing): Promise<PostingPlan> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan.
  const preview = await previewListingSlot(tx, listing.id);
  const priced = preview.mode === 'payment' && (await isBillingOpen(tx, actor));
  return { preview, options: priced ? await postingFeeOptions(tx, listing) : [] };
}

/**
 * Opens the order for a listing that needs a slot it does not have: one posting-fee line for the chosen duration, targeting the
 * listing, marked with what the lister was doing (`submit`, `resubmit`, `renew`) so the confirmation knows how to review it. An open
 * order for the same listing and duration is returned instead of a second one.
 */
export async function openPostingOrder(
  tx: Tx,
  actor: Actor,
  input: { listing: PostingListing; duration_days: number | null | undefined; trigger: PostingTrigger },
): Promise<OrderView> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan; `checkout` asks `order.create` itself.
  await assertBillingOpen(tx, actor);
  const options = await postingFeeOptions(tx, input.listing);
  if (options.length === 0) throw new DomainError('posting_fee_unavailable');
  if (input.duration_days === null || input.duration_days === undefined) throw new DomainError('duration_required');
  const option = options.find((o) => o.duration_days === input.duration_days);
  if (!option) throw new DomainError('invalid_duration');
  const open = await lockAndFindOpenOrder(tx, { listingId: input.listing.id, productId: option.product_id });
  if (open) return open;
  return checkout(tx, actor, {
    items: [
      {
        product_id: option.product_id,
        quantity: 1,
        target_listing_id: input.listing.id,
        meta: { trigger: input.trigger, duration_days: option.duration_days },
      },
    ],
  });
}
