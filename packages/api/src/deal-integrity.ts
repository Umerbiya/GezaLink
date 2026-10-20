/**
 */
import type { Prisma } from '@Gezalink/database';
import Decimal from 'decimal.js';
import { SYSTEM_SETTING_DEFAULTS } from './system-settings';

// §10 variance band: closing must be at least this fraction of the accepted offer,
// else it's ">~10% below" and routes to supervisor approval before commission.
const VARIANCE_MIN_RATIO = 0.9;

/**
 * Returns a human reason if this deal must NOT materialize commission without
 * a city-admin+ supervisor approval, or null if it's clear. Two triggers: (1)
 * an unresolved tenant confirmation (`pending`/`mismatch` — only ever set for
 * premium-broker closes; witnessed and non-broker closes are `not_required`
 * and never hold here), and (2) closing_price more than ~10% below
 * accepted_offer_amount. NULL accepted amount = no comparison basis (don't
 * block), matching computeVariancePct in transactions.ts.
 *
 * P4.4 adds a third trigger: the gap between the signed paper's agreed amount and the
 * closing price (`agreed_amount_variance_pct`, stored at close by trg_deal_agreed_variance)
 * beyond `tolerancePct`, in either direction. Null = no agreement to compare, no block.
 */
export function integrityHoldReason(
  t: {
    closing_price: Prisma.Decimal;
    accepted_offer_amount: Prisma.Decimal | null;
    tenant_confirmation_status: string;
    agreed_amount_variance_pct?: Prisma.Decimal | null;
  },
  tolerancePct: number = SYSTEM_SETTING_DEFAULTS.variance_tolerance_pct,
): string | null {
  if (t.tenant_confirmation_status === 'mismatch') {
    return 'The tenant reported a mismatch on the confirmed closing amount';
  }
  if (t.tenant_confirmation_status === 'pending') {
    return 'Awaiting the tenant’s confirmation of the closing amount';
  }
  if (t.accepted_offer_amount) {
    const accepted = new Decimal(t.accepted_offer_amount.toString());
    if (!accepted.isZero()) {
      const closing = new Decimal(t.closing_price.toString());
      if (closing.lessThan(accepted.times(VARIANCE_MIN_RATIO))) {
        return 'Closing amount is more than 10% below the accepted offer';
      }
    }
  }
  if (t.agreed_amount_variance_pct != null) {
    const gap = new Decimal(t.agreed_amount_variance_pct.toString());
    if (gap.abs().greaterThan(tolerancePct)) {
      return `Closing price differs from the signed agreement by ${gap.toFixed(2)}% (tolerance ${tolerancePct}%)`;
    }
  }
  return null;
}
