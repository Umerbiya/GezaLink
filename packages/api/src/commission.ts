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

// ============================================================================
// Versioned CommissionRule model (pr.web-portal §1.4) — the authoritative model.
//
// Unlike the legacy split above (where four shares of the CLOSING PRICE sum to
// 100), a CommissionRule first takes total_commission_pct of the closing price to
// get the TOTAL COMMISSION, then splits that by four fractions summing to 1.0000.
// The company share is computed as the residual (total − broker − subcity − city)
// so the four payouts always sum EXACTLY to the total commission after rounding.
// ============================================================================

export interface CommissionRuleInput {
  total_commission_pct: number | string | Decimal;
  company_pct: number | string | Decimal;
  city_pct: number | string | Decimal;
  subcity_pct: number | string | Decimal;
  broker_pct: number | string | Decimal;
}

/**
 * Compute the ETB commission and per-payee split from a CommissionRule.
 *
 * @throws {Error} COMMISSION_SPLIT_INVALID if split fractions don't sum to 1.0000
 *   or total_commission_pct is outside (0, 1].
 */
export function computeCommissionFromRule(
  closingPrice: number | string | Decimal,
  rule: CommissionRuleInput,
): CommissionSplitResult {
  const totalPct = new Decimal(rule.total_commission_pct.toString());
  const company = new Decimal(rule.company_pct.toString());
  const city = new Decimal(rule.city_pct.toString());
  const subcity = new Decimal(rule.subcity_pct.toString());
  const broker = new Decimal(rule.broker_pct.toString());

  const fracSum = company.plus(city).plus(subcity).plus(broker);
  if (!fracSum.equals(1)) {
    throw new Error(
      `COMMISSION_SPLIT_INVALID: split fractions sum to ${fracSum.toFixed(4)}, expected 1.0000`,
    );
  }
  if (totalPct.lte(0) || totalPct.gt(1)) {
    throw new Error(
      `COMMISSION_SPLIT_INVALID: total_commission_pct ${totalPct.toFixed(4)} is outside (0, 1]`,
    );
  }

  const price = new Decimal(closingPrice.toString());
  const total_commission = price.times(totalPct).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const round = (frac: Decimal): Decimal =>
    total_commission.times(frac).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const brokerAmt = round(broker);
  const subcityAmt = round(subcity);
  const cityAmt = round(city);
  // Company absorbs the rounding residual so the four sum exactly to the total.
  const companyAmt = total_commission.minus(brokerAmt).minus(subcityAmt).minus(cityAmt);

  return {
    amounts: {
      broker: brokerAmt,
      subcity_admin: subcityAmt,
      city_admin: cityAmt,
      company: companyAmt,
    },
    total_commission,
  };
}
