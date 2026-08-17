import type { OfferStatus } from '@Gezalink/api/public/offers-core';

/**
 * Offer status → pill copy + colour, ported verbatim from the mobile source of
 * truth (`marketplace-app/src/app/offers/index.tsx` and `offers/[id].tsx`) so the
 * two clients stay in sync. Web token map: gold = "your turn", brand = accepted,
 * muted = every other/terminal state.
 */

const GOLD = 'bg-gold-bg text-gold';
const BRAND = 'bg-brand text-primary-foreground';
const MUTED = 'bg-muted text-muted-foreground';

export interface StatusPill {
  label: string;
  className: string;
}

/** My Offers list — always the tenant's perspective (mobile `offers/index.tsx`). */
export function myOfferStatusPill(status: OfferStatus): StatusPill {
  switch (status) {
    case 'awaiting_tenant':
      return { label: 'Your turn', className: GOLD };
    case 'awaiting_owner':
      return { label: 'With owner', className: MUTED };
    case 'accepted':
      return { label: 'Accepted', className: BRAND };
    case 'declined':
      return { label: 'Declined', className: MUTED };
    case 'withdrawn':
      return { label: 'Withdrawn', className: MUTED };
    case 'auto_declined':
      return { label: 'Closed', className: MUTED };
    case 'fell_through':
      return { label: 'Fell through', className: MUTED };
    case 'expired':
      return { label: 'Expired', className: MUTED };
  }
}

/** Thread header — role-aware, since either party can view (mobile `offers/[id].tsx`). */
export function threadStatusPill(status: OfferStatus, isMyTurn: boolean): StatusPill {
  switch (status) {
    case 'awaiting_owner':
    case 'awaiting_tenant':
      return isMyTurn
        ? { label: 'Your turn', className: GOLD }
        : { label: 'With the owner', className: MUTED };
    case 'accepted':
      return { label: 'Accepted', className: BRAND };
    case 'declined':
      return { label: 'Declined', className: MUTED };
    case 'withdrawn':
      return { label: 'Withdrawn', className: MUTED };
    case 'auto_declined':
      return { label: 'Closed', className: MUTED };
    case 'fell_through':
      return { label: 'Fell through', className: MUTED };
    case 'expired':
      return { label: 'Expired', className: MUTED };
  }
}

/** Group a bare integer string in thousands without ever touching a float. */
export function groupThousands(amount: string): string {
  const [intPart, frac] = amount.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${grouped}.${frac}` : grouped;
}
