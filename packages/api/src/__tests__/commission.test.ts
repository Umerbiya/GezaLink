import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import { computeCommissionSplit, computeCommissionFromRule } from '../commission';

// §3 / §6.5 — commission math + sum-to-100 enforcement. The split calculator is
// the money-critical core: it must sum shares to exactly 100, apply
// closing_price × share%, and round each payee to 2 d.p. with ROUND_HALF_UP.

const VALID_SPLIT = {
  broker_share_percentage: '30',
  subcity_admin_share_percentage: '25',
  city_admin_share_percentage: '20',
  company_share_percentage: '25',
};

describe('computeCommissionSplit', () => {
  it('computes each payee amount as closing_price × share%', () => {
    const { amounts } = computeCommissionSplit('100000', VALID_SPLIT);
    expect(amounts.broker.toFixed(2)).toBe('30000.00');
    expect(amounts.subcity_admin.toFixed(2)).toBe('25000.00');
    expect(amounts.city_admin.toFixed(2)).toBe('20000.00');
    expect(amounts.company.toFixed(2)).toBe('25000.00');
  });

  it('total_commission equals the sum of the four payee amounts', () => {
    const { amounts, total_commission } = computeCommissionSplit('100000', VALID_SPLIT);
    const summed = amounts.broker
      .plus(amounts.subcity_admin)
      .plus(amounts.city_admin)
      .plus(amounts.company);
    expect(total_commission.equals(summed)).toBe(true);
    // 100% of the split is applied, so total == closing price here.
    expect(total_commission.toFixed(2)).toBe('100000.00');
  });

  it('throws COMMISSION_SPLIT_INVALID when shares do not sum to 100', () => {
    expect(() =>
      computeCommissionSplit('100000', {
        broker_share_percentage: '30',
        subcity_admin_share_percentage: '25',
        city_admin_share_percentage: '20',
        company_share_percentage: '20', // sums to 95
      }),
    ).toThrowError(/COMMISSION_SPLIT_INVALID/);
  });

  it('throws when shares sum to just over 100 (100.01)', () => {
    expect(() =>
      computeCommissionSplit('100000', {
        broker_share_percentage: '30.01',
        subcity_admin_share_percentage: '25',
        city_admin_share_percentage: '20',
        company_share_percentage: '25',
      }),
    ).toThrowError(/COMMISSION_SPLIT_INVALID/);
  });

  it('rounds each payee to 2 d.p. using ROUND_HALF_UP', () => {
    // 100.04 × 12.5% = 12.505 exactly → the 3rd decimal is a 5, so ROUND_HALF_UP
    // must round *up* to 12.51 (a truncating/round-down impl would give 12.50).
    const { amounts } = computeCommissionSplit('100.04', {
      broker_share_percentage: '12.5',
      subcity_admin_share_percentage: '12.5',
      city_admin_share_percentage: '25',
      company_share_percentage: '50',
    });
    expect(amounts.broker.toFixed(2)).toBe('12.51');
    expect(amounts.subcity_admin.toFixed(2)).toBe('12.51');
    expect(amounts.city_admin.toFixed(2)).toBe('25.01'); // 100.04 × 0.25
    expect(amounts.company.toFixed(2)).toBe('50.02'); // 100.04 × 0.50
  });

  it('accepts number, string, and Decimal inputs interchangeably', () => {
    const asNumbers = computeCommissionSplit(100000, {
      broker_share_percentage: 30,
      subcity_admin_share_percentage: 25,
      city_admin_share_percentage: 20,
      company_share_percentage: 25,
    });
    const asDecimals = computeCommissionSplit(new Decimal('100000'), {
      broker_share_percentage: new Decimal('30'),
      subcity_admin_share_percentage: new Decimal('25'),
      city_admin_share_percentage: new Decimal('20'),
      company_share_percentage: new Decimal('25'),
    });
    expect(asNumbers.amounts.broker.toFixed(2)).toBe('30000.00');
    expect(asDecimals.amounts.broker.toFixed(2)).toBe('30000.00');
  });

  it('handles a 100/0/0/0 single-payee split', () => {
    const { amounts, total_commission } = computeCommissionSplit('50000', {
      broker_share_percentage: '0',
      subcity_admin_share_percentage: '0',
      city_admin_share_percentage: '0',
      company_share_percentage: '100',
    });
    expect(amounts.company.toFixed(2)).toBe('50000.00');
    expect(amounts.broker.toFixed(2)).toBe('0.00');
    expect(total_commission.toFixed(2)).toBe('50000.00');
  });

  it('preserves precision for large closing prices without float drift', () => {
    const { amounts } = computeCommissionSplit('999999999.99', VALID_SPLIT);
    // 30% of 999,999,999.99 = 299,999,999.997 → half-up → 299,999,999.997 rounds to 300000000.00? No:
    // .997 at 2 d.p. → 300000000.00 is wrong; it's 299999999.997 → 299999999.997 → 300000000.00
    // Verify against Decimal directly to avoid a hand-computed mistake.
    const expected = new Decimal('999999999.99')
      .times(new Decimal('30').dividedBy(100))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    expect(amounts.broker.equals(expected)).toBe(true);
  });
});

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
