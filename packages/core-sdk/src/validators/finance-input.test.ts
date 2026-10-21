import { describe, expect, it } from 'vitest';
import {
  approvePayoutSchema,
  boostPackageSchema,
  createCommissionRuleSchema,
  fractionField,
  moneyAmount,
  raiseDisputeSchema,
  requestAdjustmentSchema,
  resolveDisputeSchema,
  submitCommissionPaymentSchema,
} from './finance-input';

const ID = '11111111-1111-4111-8111-111111111111';

describe('moneyAmount', () => {
  const unsigned = moneyAmount('Amount');
  const signed = moneyAmount('Amount', { signed: true });

  it('normalises to two decimals', () => {
    expect(unsigned.parse('12.5')).toBe('12.50');
    expect(unsigned.parse(' 007 ')).toBe('7.00');
    expect(unsigned.parse(0.5)).toBe('0.50');
    expect(signed.parse('-3.1')).toBe('-3.10');
  });
  it('rejects negatives unless signed', () => {
    expect(unsigned.safeParse('-1').success).toBe(false);
    expect(signed.safeParse('-1').success).toBe(true);
  });
  it('rejects zero unless allowed', () => {
    expect(unsigned.safeParse('0.00').success).toBe(false);
    expect(signed.safeParse('-0').success).toBe(false);
    expect(moneyAmount('Amount', { allowZero: true }).safeParse('0').success).toBe(true);
  });
  it('rejects over-precision instead of rounding', () => {
    const r = unsigned.safeParse('1.005');
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toMatch(/2 decimal places/);
  });
  it.each(['abc', '', '1e5', '1,000', '0x10', 'NaN', 'Infinity', '1.', '.5', '9999999999999.99x', '12345678901234'])(
    'rejects %j',
    (v) => expect(unsigned.safeParse(v).success).toBe(false),
  );
  it('rejects non-finite numbers and the wrong type', () => {
    expect(unsigned.safeParse(NaN).success).toBe(false);
    expect(unsigned.safeParse(Infinity).success).toBe(false);
    expect(unsigned.safeParse(null).success).toBe(false);
  });
  it('accepts the column maximum', () => {
    expect(unsigned.parse('9999999999999.99')).toBe('9999999999999.99');
  });
});

describe('fractionField', () => {
  const f = fractionField('Share');
  it.each(['0', '1', '0.05', '0.0500', '.5', '1.0'])('accepts %s', (v) => expect(f.safeParse(v).success).toBe(true));
  it.each(['1.5', '-0.1', '0.12345', 'x', '', '2'])('rejects %s', (v) => expect(f.safeParse(v).success).toBe(false));
});

describe('requestAdjustmentSchema', () => {
  const base = { transactionId: ID, amount: '-250.5', reason: ' Fee refund ' };
  it('accepts a signed amount and trims the reason', () => {
    const r = requestAdjustmentSchema.parse(base);
    expect(r.amount).toBe('-250.50');
    expect(r.reason).toBe('Fee refund');
  });
  it('rejects zero, non-numeric and over-precision amounts with a field path', () => {
    for (const amount of ['0', 'ten', '1.234']) {
      const r = requestAdjustmentSchema.safeParse({ ...base, amount });
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues[0].path).toEqual(['amount']);
    }
  });
  it('rejects a missing reason and a malformed id', () => {
    expect(requestAdjustmentSchema.safeParse({ ...base, reason: '  ' }).success).toBe(false);
    expect(requestAdjustmentSchema.safeParse({ ...base, transactionId: 't1' }).success).toBe(false);
  });
});

describe('submitCommissionPaymentSchema', () => {
  const base = { payoutId: ID, payment_channel: 'bank_transfer', payment_reference: 'TX-1', payment_date: '2026-01-02' };
  it('accepts a past date', () => expect(submitCommissionPaymentSchema.safeParse(base).success).toBe(true));
  it('rejects a future date, a bad date, an unknown channel and a blank reference', () => {
    expect(submitCommissionPaymentSchema.safeParse({ ...base, payment_date: '2999-01-01' }).success).toBe(false);
    expect(submitCommissionPaymentSchema.safeParse({ ...base, payment_date: 'tomorrow' }).success).toBe(false);
    expect(submitCommissionPaymentSchema.safeParse({ ...base, payment_channel: 'crypto' }).success).toBe(false);
    expect(submitCommissionPaymentSchema.safeParse({ ...base, payment_reference: ' ' }).success).toBe(false);
  });
});

describe('approvePayoutSchema', () => {
  it('needs at least one uuid and caps the batch', () => {
    expect(approvePayoutSchema.safeParse({ payoutIds: [] }).success).toBe(false);
    expect(approvePayoutSchema.safeParse({ payoutIds: ['x'] }).success).toBe(false);
    expect(approvePayoutSchema.safeParse({ payoutIds: [ID] }).success).toBe(true);
    expect(approvePayoutSchema.safeParse({ payoutIds: Array(201).fill(ID) }).success).toBe(false);
  });
});

describe('createCommissionRuleSchema', () => {
  const base = {
    contractType: 'rental', listingSource: 'standard_broker_sourced', totalCommissionPct: '0.05',
    companyPct: '0.4', cityPct: '0.2', subcityPct: '0.1', brokerPct: '0.3',
  };
  it('accepts a split that sums to 1', () => expect(createCommissionRuleSchema.safeParse(base).success).toBe(true));
  it('rejects a split that does not sum to 1, without float drift', () => {
    const r = createCommissionRuleSchema.safeParse({ ...base, brokerPct: '0.31' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toMatch(/sum to exactly 1\.0000 \(got 1\.0100\)/);
    expect(createCommissionRuleSchema.safeParse({ ...base, companyPct: '0.1', cityPct: '0.2', subcityPct: '0.3', brokerPct: '0.4' }).success).toBe(true);
  });
  it('rejects a zero or >1 total and unknown enums', () => {
    expect(createCommissionRuleSchema.safeParse({ ...base, totalCommissionPct: '0' }).success).toBe(false);
    expect(createCommissionRuleSchema.safeParse({ ...base, totalCommissionPct: '1.2' }).success).toBe(false);
    expect(createCommissionRuleSchema.safeParse({ ...base, contractType: 'lease' }).success).toBe(false);
  });
});

describe('boostPackageSchema', () => {
  const base = { label: '7 days', duration_days: 7, price_etb: '500' };
  it('accepts and normalises', () => expect(boostPackageSchema.parse(base).price_etb).toBe('500.00'));
  it('rejects bad durations and prices', () => {
    expect(boostPackageSchema.safeParse({ ...base, duration_days: 0 }).success).toBe(false);
    expect(boostPackageSchema.safeParse({ ...base, duration_days: 1.5 }).success).toBe(false);
    expect(boostPackageSchema.safeParse({ ...base, price_etb: '-5' }).success).toBe(false);
    expect(boostPackageSchema.safeParse({ ...base, price_etb: '0' }).success).toBe(false);
  });
});

describe('disputes', () => {
  it('raise needs a deal or payout, a uuid and a 5 character reason', () => {
    const base = { subjectType: 'payout', subjectId: ID, reason: 'Wrong amount paid' };
    expect(raiseDisputeSchema.safeParse(base).success).toBe(true);
    expect(raiseDisputeSchema.safeParse({ ...base, subjectType: 'showing' }).success).toBe(false);
    expect(raiseDisputeSchema.safeParse({ ...base, reason: 'no' }).success).toBe(false);
  });
  it('resolve validates split amounts as money', () => {
    const base = { disputeId: ID, resolution: 'split', note: 'Agreed', splits: { tenant: '10.5', platform: 4.5 } };
    const r = resolveDisputeSchema.parse(base);
    expect(r.splits).toEqual({ tenant: '10.50', platform: '4.50' });
    expect(resolveDisputeSchema.safeParse({ ...base, splits: { tenant: -1 } }).success).toBe(false);
    expect(resolveDisputeSchema.safeParse({ ...base, splits: { tenant: '1.001' } }).success).toBe(false);
    expect(resolveDisputeSchema.safeParse({ ...base, resolution: 'whatever' }).success).toBe(false);
    expect(resolveDisputeSchema.safeParse({ ...base, note: ' ' }).success).toBe(false);
  });
});
