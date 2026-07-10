import { describe, expect, it } from '@jest/globals';
import { abbreviateNumber, formatPrice, formatPriceCompact, groupThousands } from '@/lib/format';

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
