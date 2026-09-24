/**
 * Commission split calculator.
 *
 * All arithmetic uses decimal.js to prevent IEEE-754 rounding errors.
 */
import Decimal from 'decimal.js';

// Configured once globally — never use number precision that differs here.
Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export interface CommissionSplitResult {
  amounts: {
    broker: Decimal;
    subcity_admin: Decimal;
    city_admin: Decimal;
    company: Decimal;
  };
  total_commission: Decimal;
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
