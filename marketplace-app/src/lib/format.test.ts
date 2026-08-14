import { describe, expect, it } from '@jest/globals';
import {
  abbreviateNumber,
  formatAmount,
  formatPrice,
  formatPriceCompact,
  groupThousands,
} from '@/lib/format';

describe('groupThousands', () => {
  it('adds thousands separators', () => {
    expect(groupThousands(45000)).toBe('45,000');
    expect(groupThousands(8500000)).toBe('8,500,000');
    expect(groupThousands(999)).toBe('999');
    expect(groupThousands(0)).toBe('0');
  });
  it('rounds fractional input', () => {
    expect(groupThousands(1234.6)).toBe('1,235');
  });
});

describe('formatAmount', () => {
  it('groups a Postgres numeric string and drops the cents', () => {
    expect(formatAmount('45000.00')).toBe('45,000');
    expect(formatAmount('8500000.00')).toBe('8,500,000');
    expect(formatAmount('999.00')).toBe('999');
  });
  it('groups raw user-typed digits (no decimal part)', () => {
    expect(formatAmount('1250000')).toBe('1,250,000');
  });
  it('strips leading zeros and coerces empty/garbage to "0"', () => {
    expect(formatAmount('045000')).toBe('45,000');
    expect(formatAmount('')).toBe('0');
    expect(formatAmount('0.00')).toBe('0');
  });
  it('never loses precision on large amounts beyond JS safe-integer range', () => {
    // 9_007_199_254_740_993 = Number.MAX_SAFE_INTEGER + 2, which a float would
    // round to ...992 — the string path preserves every digit.
    expect(formatAmount('9007199254740993')).toBe('9,007,199,254,740,993');
  });
});

describe('formatPrice', () => {
  it('formats monthly rent', () => {
    expect(formatPrice(55000, 'month')).toBe('55,000 ETB / month');
  });
  it('formats a sale (no suffix)', () => {
    expect(formatPrice(8500000, 'sale')).toBe('8,500,000 ETB');
  });
  it('defaults to monthly', () => {
    expect(formatPrice(1000)).toBe('1,000 ETB / month');
  });
});

describe('abbreviateNumber', () => {
  it('abbreviates millions and thousands with at most one decimal', () => {
    expect(abbreviateNumber(30_000_000)).toBe('30M');
    expect(abbreviateNumber(8_500_000)).toBe('8.5M');
    expect(abbreviateNumber(129_500)).toBe('129.5K');
    expect(abbreviateNumber(45_000)).toBe('45K');
  });
  it('groups values below a thousand', () => {
    expect(abbreviateNumber(850)).toBe('850');
  });
});

describe('formatPriceCompact', () => {
  it('suffixes monthly rent with /mo', () => {
    expect(formatPriceCompact(129_500, 'month')).toBe('129.5K ETB/mo');
  });
  it('omits the suffix for a sale', () => {
    expect(formatPriceCompact(30_000_000, 'sale')).toBe('30M ETB');
  });
});
