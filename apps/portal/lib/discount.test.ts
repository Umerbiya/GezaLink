import { describe, expect, it } from 'vitest';
import { sortDeals, type DiscountItem } from './discount';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const hours = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
const deal = (id: string, price: string, dealPrice: string, endsInHours: number): DiscountItem & { id: string } => ({
  id,
  price,
  deal_price: dealPrice,
  deal_expires_at: hours(endsInHours),
});

const a = deal('a', '100', '90', 72); // 10 % off, ends last, deal price 90
const b = deal('b', '100', '50', 10); // 50 % off, ends first, deal price 50
const c = deal('c', '1000', '800', 30); // 20 % off, ends middle, deal price 800

describe('sortDeals', () => {
  it('orders by soonest expiry', () => {
    expect(sortDeals([a, b, c], 'ending', NOW).map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('orders by biggest percentage cut', () => {
    expect(sortDeals([a, b, c], 'discount', NOW).map((i) => i.id)).toEqual(['b', 'c', 'a']);
    expect(sortDeals([c, a, b], 'discount', NOW).map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('orders by lowest deal price', () => {
    expect(sortDeals([a, b, c], 'price', NOW).map((i) => i.id)).toEqual(['b', 'a', 'c']);
  });

  it('does not mutate its input and puts an expired deal last when sorting by cut', () => {
    const expired = { id: 'x', price: '100', deal_price: '1', deal_expires_at: hours(-1) };
    const input = [expired, a];
    expect(sortDeals(input, 'discount', NOW).map((i) => i.id)).toEqual(['a', 'x']);
    expect(input.map((i) => i.id)).toEqual(['x', 'a']);
  });
});
