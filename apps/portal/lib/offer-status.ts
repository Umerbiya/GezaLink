import type { OfferStatus } from '@Gezalink/api/public/offers-core';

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

/** My Offers list — always the tenant's perspective (mobile `offers/index.tsx`). */
export function myOfferStatusPill(status: OfferStatus): StatusPill {
  switch (status) {
    case 'awaiting_tenant':
      return { labelKey: 'status.yourTurn', className: GOLD };
    case 'awaiting_owner':
      return { labelKey: 'status.withOwner', className: MUTED };
    case 'accepted':
      return { labelKey: 'status.accepted', className: BRAND };
    case 'declined':
      return { labelKey: 'status.declined', className: MUTED };
    case 'withdrawn':
      return { labelKey: 'status.withdrawn', className: MUTED };
    case 'auto_declined':
      return { labelKey: 'status.closed', className: MUTED };
    case 'fell_through':
      return { labelKey: 'status.fellThrough', className: MUTED };
    case 'expired':
      return { labelKey: 'status.expired', className: MUTED };
  }
}

/** Thread header — role-aware, since either party can view (mobile `offers/[id].tsx`). */
export function threadStatusPill(status: OfferStatus, isMyTurn: boolean): StatusPill {
  switch (status) {
    case 'awaiting_owner':
    case 'awaiting_tenant':
      return isMyTurn
        ? { labelKey: 'status.yourTurn', className: GOLD }
        : { labelKey: 'status.withTheOwner', className: MUTED };
    case 'accepted':
      return { labelKey: 'status.accepted', className: BRAND };
    case 'declined':
      return { labelKey: 'status.declined', className: MUTED };
    case 'withdrawn':
      return { labelKey: 'status.withdrawn', className: MUTED };
    case 'auto_declined':
      return { labelKey: 'status.closed', className: MUTED };
    case 'fell_through':
      return { labelKey: 'status.fellThrough', className: MUTED };
    case 'expired':
      return { labelKey: 'status.expired', className: MUTED };
  }
}

/** Group a bare integer string in thousands without ever touching a float. */
export function groupThousands(amount: string): string {
  const [intPart, frac] = amount.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${grouped}.${frac}` : grouped;
}
