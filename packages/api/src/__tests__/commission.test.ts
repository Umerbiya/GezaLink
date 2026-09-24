import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import { computeCommissionFromRule } from '../commission';

// §1.4 — the authoritative versioned model: total_commission_pct of the closing
// price is the commission, then split by fractions summing to 1.0000.
const RULE = {
  total_commission_pct: '0.05', // 5%
  company_pct: '0.25',
  city_pct: '0.20',
  subcity_pct: '0.25',
  broker_pct: '0.30',
};

describe('computeCommissionFromRule', () => {
  it('takes total_commission_pct of the price, then splits by fractions', () => {
    const { amounts, total_commission } = computeCommissionFromRule('1000000', RULE);
    // 5% of 1,000,000 = 50,000 total commission.
    expect(total_commission.toFixed(2)).toBe('50000.00');
    expect(amounts.broker.toFixed(2)).toBe('15000.00'); // 30% of 50k
    expect(amounts.subcity_admin.toFixed(2)).toBe('12500.00'); // 25%
    expect(amounts.city_admin.toFixed(2)).toBe('10000.00'); // 20%
    expect(amounts.company.toFixed(2)).toBe('12500.00'); // 25% (residual)
  });

  it('keeps the four payees summing EXACTLY to the total (company absorbs residual)', () => {
    // A price/split that forces rounding residual onto company.
    const { amounts, total_commission } = computeCommissionFromRule('333333.33', {
      total_commission_pct: '0.03',
      company_pct: '0.3334',
      city_pct: '0.3333',
      subcity_pct: '0.3333',
      broker_pct: '0.0000',
    });
    const summed = amounts.broker
      .plus(amounts.subcity_admin)
      .plus(amounts.city_admin)
      .plus(amounts.company);
    expect(summed.equals(total_commission)).toBe(true);
  });

  it('throws when split fractions do not sum to 1.0000', () => {
    expect(() =>
      computeCommissionFromRule('1000000', { ...RULE, broker_pct: '0.31' }),
    ).toThrowError(/COMMISSION_SPLIT_INVALID/);
  });

  it('throws when total_commission_pct is 0 or above 1', () => {
    expect(() => computeCommissionFromRule('1000000', { ...RULE, total_commission_pct: '0' })).toThrowError(
      /COMMISSION_SPLIT_INVALID/,
    );
    expect(() => computeCommissionFromRule('1000000', { ...RULE, total_commission_pct: '1.5' })).toThrowError(
      /COMMISSION_SPLIT_INVALID/,
    );
  });

  it('preserves precision for large prices without float drift', () => {
    const { total_commission } = computeCommissionFromRule('999999999.99', RULE);
    const expected = new Decimal('999999999.99')
      .times(new Decimal('0.05'))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    expect(total_commission.equals(expected)).toBe(true);
  });
});
