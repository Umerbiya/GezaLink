import { describe, it, expect } from 'vitest';
import { formatETB } from './money';

// §6.6 — Decimal-safe ETB display. Integer amounts drop decimals; non-integers
// show exactly two; big values never lose precision (string-based, no float).

describe('formatETB', () => {
  it('formats integer amounts with no decimals and thousands separators', () => {
    expect(formatETB('1250000.00')).toBe('ETB 1,250,000');
    expect(formatETB('1000')).toBe('ETB 1,000');
    expect(formatETB('999')).toBe('ETB 999');
    expect(formatETB('0')).toBe('ETB 0');
  });

  it('formats non-integer amounts with exactly two decimals', () => {
    expect(formatETB('1250000.50')).toBe('ETB 1,250,000.50');
    expect(formatETB('1250000.5')).toBe('ETB 1,250,000.50');
    expect(formatETB('0.05')).toBe('ETB 0.05');
  });

  it('drops trailing-zero fractions to integer form', () => {
    expect(formatETB('1250000.00')).toBe('ETB 1,250,000');
    expect(formatETB('42.00')).toBe('ETB 42');
  });

  it('handles negatives without producing -0', () => {
    expect(formatETB('-500.00')).toBe('ETB -500');
    expect(formatETB('-1234.5')).toBe('ETB -1,234.50');
    expect(formatETB('-0.00')).toBe('ETB 0');
  });

  it('preserves precision on very large values (no float coercion)', () => {
    expect(formatETB('9007199254740993.99')).toBe('ETB 9,007,199,254,740,993.99');
  });

  it('accepts Decimal-like objects via toString()', () => {
    const decimalLike = { toString: () => '2500.75' };
    expect(formatETB(decimalLike)).toBe('ETB 2,500.75');
  });

  it('treats null/undefined/blank/NaN as zero', () => {
    expect(formatETB(null)).toBe('ETB 0');
    expect(formatETB(undefined)).toBe('ETB 0');
    expect(formatETB('')).toBe('ETB 0');
    expect(formatETB('NaN')).toBe('ETB 0');
  });

  it('omits the symbol when asked', () => {
    expect(formatETB('1250000.50', { symbol: false })).toBe('1,250,000.50');
    expect(formatETB('1000', { symbol: false })).toBe('1,000');
  });
});
