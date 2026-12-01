import { describe, expect, it } from 'vitest';
import { discountPercent, isDiscountActive, type DealLike } from './discount';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const hours = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
const deal = (dealPrice: string | null, endsInHours: number | null, price = '100'): DealLike => ({
  price,
  dealPrice,
  dealExpiresAt: endsInHours == null ? null : hours(endsInHours),
});

describe('isDiscountActive', () => {
  it('is active until the expiry passes', () => {
    expect(isDiscountActive(deal('90', 5), NOW)).toBe(true);
    expect(isDiscountActive(deal('90', -1), NOW)).toBe(false);
  });

  it('needs both a deal price and an expiry', () => {
    expect(isDiscountActive(deal(null, 5), NOW)).toBe(false);
    expect(isDiscountActive(deal('90', null), NOW)).toBe(false);
  });
});

describe('discountPercent', () => {
  it('rounds to whole percent off the asking price', () => {
    expect(discountPercent(deal('90', 5), NOW)).toBe(10);
    expect(discountPercent(deal('666', 5, '1000'), NOW)).toBe(33);
  });

  it('is null for an expired deal, no deal or a non-positive price', () => {
    expect(discountPercent(deal('90', -1), NOW)).toBeNull();
    expect(discountPercent(deal(null, null), NOW)).toBeNull();
    expect(discountPercent(deal('90', 5, '0'), NOW)).toBeNull();
  });
});
