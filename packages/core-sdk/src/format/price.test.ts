import { describe, it, expect } from 'vitest';
import {
  formatEtb,
  formatEtbCompact,
  groupThousands,
  abbreviateNumber,
  priceUnitForPurpose,
} from './price';

// Parity spec: matches mobile `marketplace-app/src/lib/format.ts` (and its
// format.test.ts). The amount comes first, "ETB" trails, rentals carry "/ month".

describe('formatEtb', () => {
  it('appends "/ month" for rentals', () => {
    expect(formatEtb(55000, 'month')).toBe('55,000 ETB / month');
    expect(formatEtb(1000, 'month')).toBe('1,000 ETB / month');
  });

  it('omits the suffix for sales', () => {
    expect(formatEtb(8500000, 'sale')).toBe('8,500,000 ETB');
  });

  it('defaults to sale (no suffix) when no unit is given', () => {
    expect(formatEtb(45000)).toBe('45,000 ETB');
  });

  it('accepts a decimal string and drops the fractional part (no float)', () => {
    expect(formatEtb('45000.00', 'month')).toBe('45,000 ETB / month');
    expect(formatEtb('8500000.99', 'sale')).toBe('8,500,000 ETB');
  });

  it('preserves precision on values beyond Number.MAX_SAFE_INTEGER', () => {
    expect(formatEtb('9007199254740993')).toBe('9,007,199,254,740,993 ETB');
  });

  it('handles empty / NaN input as zero', () => {
    expect(formatEtb('')).toBe('0 ETB');
    expect(formatEtb('NaN')).toBe('0 ETB');
  });
});

describe('formatEtbCompact', () => {
  it('abbreviates with a monthly suffix', () => {
    expect(formatEtbCompact(129_500, 'month')).toBe('129.5K ETB/mo');
    expect(formatEtbCompact(45_000, 'month')).toBe('45K ETB/mo');
  });

  it('abbreviates sales without a suffix', () => {
    expect(formatEtbCompact(30_000_000, 'sale')).toBe('30M ETB');
  });

  it('accepts a decimal string', () => {
    expect(formatEtbCompact('30000000.00', 'sale')).toBe('30M ETB');
  });

  it('falls back to grouped thousands under 1,000', () => {
    expect(formatEtbCompact(850, 'sale')).toBe('850 ETB');
  });
});

describe('groupThousands / abbreviateNumber', () => {
  it('groups without a float coercion', () => {
    expect(groupThousands('1250000.00')).toBe('1,250,000');
    expect(groupThousands(999)).toBe('999');
    expect(groupThousands('')).toBe('0');
  });

  it('abbreviates by magnitude', () => {
    expect(abbreviateNumber(30_000_000)).toBe('30M');
    expect(abbreviateNumber(129_500)).toBe('129.5K');
    expect(abbreviateNumber(850)).toBe('850');
  });
});

describe('priceUnitForPurpose', () => {
  it('maps rent → month and everything else → sale', () => {
    expect(priceUnitForPurpose('rent')).toBe('month');
    expect(priceUnitForPurpose('sale')).toBe('sale');
    expect(priceUnitForPurpose(null)).toBe('sale');
  });
});
