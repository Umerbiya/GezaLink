import { describe, expect, it } from 'vitest';
import { orderSubject, sortOrders } from './orders';

const items = (...kinds: string[]) => kinds.map((product_kind) => ({ product_kind }));

describe('orderSubject (dec-23 4.3)', () => {
  it.each([
    ['posting_fee', 'posting'],
    ['boost_premium', 'boost'],
    ['boost_featured', 'boost'],
    ['boost_refresh', 'boost'],
    ['subscription', 'plan'],
  ])('%s is %s', (kind, subject) => {
    expect(orderSubject(items(kind))).toBe(subject);
  });
});

describe('sortOrders (dec-23 4.1)', () => {
  const order = (id: string, status: string, created_at: string) => ({ id, status, created_at });

  it('puts what the buyer has to pay first, then what is being checked, then the rest, newest first in each', () => {
    const sorted = sortOrders([
      order('done', 'confirmed', '2026-12-20T00:00:00Z'),
      order('checking', 'payment_submitted', '2026-12-10T00:00:00Z'),
      order('old-unpaid', 'awaiting_payment', '2026-12-01T00:00:00Z'),
      order('gone', 'cancelled', '2026-12-22T00:00:00Z'),
      order('turned-down', 'rejected', '2026-12-05T00:00:00Z'),
    ]);
    expect(sorted.map((o) => o.id)).toEqual(['turned-down', 'old-unpaid', 'checking', 'gone', 'done']);
  });
});
