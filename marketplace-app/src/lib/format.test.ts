import { describe, expect, it } from '@jest/globals';
import { formatPrice, groupThousands } from '@/lib/format';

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
