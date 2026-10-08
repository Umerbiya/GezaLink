import type { OfferCloseReason, OfferState } from '@Gezalink/api/public/offers-core';

/**
 * Offer status → pill *key* + colour, ported verbatim from the mobile source of
 * truth (`marketplace-app/src/app/offers/index.tsx` and `offers/[id].tsx`) so the
 * two clients stay in sync. Web token map: gold = "your turn", brand = accepted,
 * muted = every other/terminal state.
 *
 * `labelKey` is relative to the `offers` next-intl namespace — copy lives in the
 * message catalogs, never here, so the pills translate with the rest of the UI.
 */

const GOLD = 'bg-gold-bg text-gold';
const BRAND = 'bg-brand text-primary-foreground';
const MUTED = 'bg-muted text-muted-foreground';

export interface StatusPill {
  /** Key within the `offers` namespace, e.g. `status.yourTurn`. */
  labelKey: string;
  className: string;
}

type PillInput = {
  state: OfferState;
  closeReason: OfferCloseReason | null;
  ghost: boolean;
};

/**
 * Closes that were nobody's decision on the terms: the offer ended because the
 * situation changed (a competing offer won, the listing went away, the request was
 * cancelled), not because either side said no.
 */
const NEUTRAL_CLOSES: ReadonlySet<OfferCloseReason> = new Set([
  'competing_offer_won',
  'listing_unavailable',
  'requirement_closed',
]);

/**
 * Read the pill from `state`: a draft (the customer's to confirm) and an owner counter (the
 * customer's turn) are different pills, which is the distinction this screen exists to make.
 */
function pillFor(o: PillInput, viewer: 'list' | { isMyTurn: boolean }): StatusPill {
  const withOwner = viewer === 'list' ? 'status.withOwner' : 'status.withTheOwner';
  const yourTurn = { labelKey: 'status.yourTurn', className: GOLD };
  // A ghost is still live: say we are following up, never that it is dead.
  const waiting = o.ghost
    ? { labelKey: 'status.followingUp', className: MUTED }
    : { labelKey: withOwner, className: MUTED };
  const myTurn = viewer === 'list' ? true : viewer.isMyTurn;

  switch (o.state) {
    case 'draft':
      return { labelKey: 'status.toConfirm', className: GOLD };
    case 'countered':
      return myTurn ? yourTurn : waiting;
    case 'submitted':
      return myTurn && viewer !== 'list' ? yourTurn : waiting;
    case 'accepted':
      return { labelKey: 'status.accepted', className: BRAND };
    case 'rejected':
      return o.closeReason && NEUTRAL_CLOSES.has(o.closeReason)
        ? { labelKey: 'status.closed', className: MUTED }
        : { labelKey: 'status.declined', className: MUTED };
    case 'withdrawn':
      return { labelKey: 'status.withdrawn', className: MUTED };
    case 'fell_through':
      return { labelKey: 'status.fellThrough', className: MUTED };
    case 'expired':
      return { labelKey: 'status.expired', className: MUTED };
  }
}

/** My Offers list — always the customer's perspective. */
export function myOfferStatusPill(offer: PillInput): StatusPill {
  return pillFor(offer, 'list');
}

/** Thread header — role-aware, since either party can view. */
export function threadStatusPill(offer: PillInput, isMyTurn: boolean): StatusPill {
  return pillFor(offer, { isMyTurn });
}

/** Group a bare integer string in thousands without ever touching a float. */
export function groupThousands(amount: string): string {
  const [intPart, frac] = amount.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${grouped}.${frac}` : grouped;
}
