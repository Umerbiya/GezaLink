import type { OfferActorRole, OfferCloseReason, OfferState } from '@/types/offer';

/**
 * How an offer's v2 `state` is presented and who may act on it — one place, so the offers
 * list, the thread, and the owner's list never disagree about whose turn it is (they used to
 * carry three copies of this `switch`).
 *
 * The turn follows from the state alone, exactly as the server decides it in
 * `_apply_offer_response`: `submitted` waits on the property side, `countered` waits on the
 * customer. `viewer` is the side the signed-in user is on (`viewer_role` in the thread, or
 * the screen they are on for the lists): `'customer'` is the customer, `'property'` the
 * owner/broker.
 */

/** A draft or a live negotiation — the offer can still change. */
export function isOfferOpen(state: OfferState): boolean {
  return state === 'draft' || state === 'submitted' || state === 'countered';
}

/** No further negotiation actions. `accepted` counts: it can only be reported as fallen through. */
export function isOfferClosed(state: OfferState): boolean {
  return !isOfferOpen(state);
}

/** The customer must confirm an advisor-prepared draft before the owner ever sees it. */
export function needsDraftConfirmation(state: OfferState, viewer: OfferActorRole): boolean {
  return state === 'draft' && viewer === 'customer';
}

/** The viewer may accept / counter / decline right now. */
export function isMyTurn(state: OfferState, viewer: OfferActorRole): boolean {
  return (state === 'submitted' && viewer === 'property') || (state === 'countered' && viewer === 'customer');
}

/** The customer may take back an offer the owner has not answered yet. */
export function canWithdrawOffer(state: OfferState, viewer: OfferActorRole): boolean {
  return viewer === 'customer' && state === 'submitted';
}

/**
 * The offer closed without anyone rejecting the terms — the other offer won, the listing went
 * away, or the requirement was closed. Presented as "Closed", not "Declined".
 */
function closedWithoutRejection(reason: OfferCloseReason | null): boolean {
  return reason === 'competing_offer_won' || reason === 'listing_unavailable' || reason === 'requirement_closed';
}

export interface OfferStatusMeta {
  label: string;
  /** NativeWind classes: first token is the pill background, the rest is the text colour. */
  className: string;
}

const GOLD = 'bg-gold-bg text-gold';
const NEUTRAL = 'bg-card-border text-ink-secondary';
const BRAND = 'bg-brand-primary text-white';

export function offerStatusMeta(
  state: OfferState,
  ghost: boolean,
  closeReason: OfferCloseReason | null,
  viewer: OfferActorRole,
): OfferStatusMeta {
  const myTurn = isMyTurn(state, viewer);
  switch (state) {
    case 'draft':
      return viewer === 'customer'
        ? { label: 'Confirm offer', className: GOLD }
        : { label: 'Draft', className: NEUTRAL };
    case 'submitted':
    case 'countered':
      if (myTurn) return { label: viewer === 'customer' ? 'Your turn' : 'Action needed', className: GOLD };
      // The other side owes a move. When they have gone quiet GezaLink is chasing them —
      // the customer-facing reassurance; the owner just sees that the tenant is pending.
      if (ghost && viewer === 'customer') return { label: "We're following up", className: NEUTRAL };
      return { label: viewer === 'customer' ? 'With owner' : 'Awaiting tenant', className: NEUTRAL };
    case 'accepted':
      return { label: 'Accepted', className: BRAND };
    case 'rejected':
      return { label: closedWithoutRejection(closeReason) ? 'Closed' : 'Declined', className: NEUTRAL };
    case 'withdrawn':
      return { label: 'Withdrawn', className: NEUTRAL };
    case 'fell_through':
      return { label: 'Fell through', className: NEUTRAL };
    case 'expired':
      return { label: 'Expired', className: NEUTRAL };
    default:
      // A state this build does not know (a newer server): render something rather than crash.
      return { label: 'Offer', className: NEUTRAL };
  }
}

/** Splits `offerStatusMeta().className` into the pill background and the text classes. */
export function splitStatusClasses(className: string): { pill: string; text: string } {
  const [pill, ...text] = className.split(' ');
  return { pill, text: text.join(' ') };
}
