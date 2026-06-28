/**
 * Commission split calculator.
 *
 * Per spec §3: closing_price × (share_percentage / 100) — no secondary
 * platform-fee multiplication. The CommissionSetting rows already encode the
 * full intended split (e.g. broker 30%, subcity 25%, city 20%, company 25%).
 *
 * All arithmetic uses decimal.js to prevent IEEE-754 rounding errors.
 */
import Decimal from 'decimal.js';

// Configured once globally — never use number precision that differs here.
Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export interface CommissionSplitInput {
  broker_share_percentage: number | string | Decimal;
  subcity_admin_share_percentage: number | string | Decimal;
  city_admin_share_percentage: number | string | Decimal;
  company_share_percentage: number | string | Decimal;
}

export interface CommissionSplitResult {
  amounts: {
    broker: Decimal;
    subcity_admin: Decimal;
    city_admin: Decimal;
    company: Decimal;
  };
  total_commission: Decimal;
}

/**
 * Compute the ETB absolute amount for each payee.
 *
 * @throws {Error} COMMISSION_SPLIT_INVALID if shares do not sum exactly to 100.
 */
export function computeCommissionSplit(
  closingPrice: number | string | Decimal,
  commissionSetting: CommissionSplitInput,
): CommissionSplitResult {
  const brokerShare = new Decimal(commissionSetting.broker_share_percentage.toString());
  const subcityShare = new Decimal(
    commissionSetting.subcity_admin_share_percentage.toString(),
  );
  const cityShare = new Decimal(
    commissionSetting.city_admin_share_percentage.toString(),
  );
  const companyShare = new Decimal(
    commissionSetting.company_share_percentage.toString(),
  );

  const totalShare = brokerShare
    .plus(subcityShare)
    .plus(cityShare)
    .plus(companyShare);

  if (!totalShare.equals(100)) {
    throw new Error(
      `COMMISSION_SPLIT_INVALID: shares sum to ${totalShare.toFixed(2)}, expected 100.00`,
    );
  }

  const price = new Decimal(closingPrice.toString());

  /** Percentage of the closing price → ETB, rounded to 2 d.p. */
  const toAmount = (share: Decimal): Decimal =>
    price.times(share.dividedBy(100)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const amounts = {
    broker: toAmount(brokerShare),
    subcity_admin: toAmount(subcityShare),
    city_admin: toAmount(cityShare),
    company: toAmount(companyShare),
  };

  const total_commission = amounts.broker
    .plus(amounts.subcity_admin)
    .plus(amounts.city_admin)
    .plus(amounts.company);

  return { amounts, total_commission };
}
