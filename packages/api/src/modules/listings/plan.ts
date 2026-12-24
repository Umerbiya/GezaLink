/**
 * `listings` — the plan for step 7, "Review & publish" (S4.4, spec monetization §3, listing-lifecycle §1).
 *
 * The question the lister is asking before they press the button: what will this cost me? One of four answers, from billing:
 *
 * | mode | when | what the screen shows |
 * |---|---|---|
 * | `slot` | stock covers it (a credit, a migration or grant slot, a subscription slot, a paid-for slot) | "Uses your credit", "Uses a slot from your plan": nothing to pay, `duration_days` is how long it keeps the listing live |
 * | `free_window` | `billing_enforce` is off and nothing is in stock | "Free during the launch window", `duration_days` long |
 * | `payment` | billing enforces and nothing is in stock | the price of each duration (`options`), then checkout |
 * | `awaiting_payment` | the listing is already in `pending_payment` | the open order and how to pay it (`order`) |
 *
 * It spends nothing (`_peek_listing_slot` reads the pick `consumeListingSlot` would make), so the screen can be opened any number of
 * times. Which door it will take (submit, resubmit after a rejection, renew after expiry) is `kind`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import * as billing from '../billing';
import { findListing } from './queries';
import type { ListingStatus } from './rules';
import { summarizeOrder, type OrderSummary } from './transitions';

export type SubmitKind = 'submit' | 'resubmit' | 'renew';
export type SubmitMode = 'slot' | 'free_window' | 'payment' | 'awaiting_payment';

export interface SubmitPlan {
  listing_id: string;
  status: ListingStatus;
  kind: SubmitKind;
  mode: SubmitMode;
  /** Whose stock the slot is (`slot` mode only). */
  source: billing.ListingSlotSource | null;
  /** How long the slot keeps the listing live (`slot` and `free_window`). */
  duration_days: number | null;
  /** The price of each duration (`payment` mode), cheapest first. Empty when the catalog has no priced product for this listing. */
  options: billing.PostingFeeOption[];
  /** The order waiting on the lister (`awaiting_payment` mode). */
  order: OrderSummary | null;
}

export async function getSubmitPlan(tx: Tx, actor: Actor, input: { id: string }): Promise<SubmitPlan> {
  const rec = await findListing(tx, input.id);
  if (!rec || rec.deleted_at) throw new DomainError('not_found');
  const status = rec.status as ListingStatus;
  assertCan(actor, status === 'expired' ? 'listing.renew' : 'listing.submit', { listingOwnerId: rec.owner_id });
  if (!['draft', 'rejected', 'expired', 'pending_payment'].includes(status)) throw new DomainError('invalid_status');

  const kind: SubmitKind = status === 'expired' ? 'renew' : status === 'rejected' ? 'resubmit' : 'submit';
  const base = { listing_id: rec.id, status, kind, source: null, duration_days: null, options: [], order: null } satisfies Omit<SubmitPlan, 'mode'>;

  if (status === 'pending_payment') {
    const open = await billing.findOpenListingOrder(tx, rec.id);
    return { ...base, mode: 'awaiting_payment', order: open ? summarizeOrder(open) : null };
  }

  const plan = rec.category
    ? await billing.postingPlan(tx, actor, { id: rec.id, category: rec.category, purpose: rec.purpose })
    : { preview: await billing.previewListingSlot(tx, rec.id), options: [] };
  const { preview } = plan;
  if (preview.mode === 'slot') return { ...base, mode: 'slot', source: preview.source, duration_days: preview.duration_days };
  if (preview.mode === 'free_window') return { ...base, mode: 'free_window', duration_days: preview.duration_days };
  return { ...base, mode: 'payment', options: plan.options };
}
