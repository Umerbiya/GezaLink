/**
 * Offer vocabulary for the portal (stage-3.md Phase 3.3 moves the offer detail
 * under `/admin/offers/[id]`). One place for what an offer's state is called, so
 * the detail page, the timeline and the queues say the same thing.
 *
 * States are `OfferStatus`. **Ghost is not a state**: it is `ghost_at IS NOT
 * NULL` on a `submitted` or `countered` offer, so it is shown beside the state,
 * never instead of it.
 */

export const OFFER_STATE_LABEL: Record<string, string> = {
  draft: 'Draft — awaiting the customer',
  submitted: 'With the property side',
  countered: 'Counter — awaiting the customer',
  accepted: 'Accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
  fell_through: 'Fell through',
};

export const OFFER_STATE_VARIANT: Record<string, 'destructive' | 'default' | 'secondary' | 'outline'> = {
  draft: 'outline',
  submitted: 'default',
  countered: 'outline',
  accepted: 'secondary',
  rejected: 'destructive',
  withdrawn: 'secondary',
  expired: 'secondary',
  fell_through: 'destructive',
};

/** Why an offer closed, in a phrase. Mirrors `OfferCloseReason`. */
export const OFFER_CLOSE_REASON_LABEL: Record<string, string> = {
  rejected_by_property: 'The property side rejected it',
  rejected_by_customer: 'The customer rejected the counter',
  competing_offer_won: 'A competing offer won the reserve',
  listing_unavailable: 'The listing is no longer available',
  requirement_closed: "The customer's requirement was closed",
  customer_withdrew: 'The customer withdrew it',
  ghost_exit: 'Closed after the property side stayed unreachable',
  ttl_elapsed: 'It expired without a response',
};

/** An offer is still a negotiation in these states. */
export const LIVE_OFFER_STATES: readonly string[] = ['draft', 'submitted', 'countered'];

export function isLiveOffer(state: string): boolean {
  return LIVE_OFFER_STATES.includes(state);
}

export const OFFER_EVENT_LABEL: Record<string, string> = {
  offer: 'Offer submitted',
  counter: 'Counteroffer',
  accept: 'Accepted',
  decline: 'Declined',
  withdraw: 'Withdrawn',
  auto_decline: 'Auto-declined',
  fell_through: 'Fell through',
};
