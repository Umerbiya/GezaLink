import { describe, expect, it } from '@jest/globals';

import { orderSubject, sortOrders } from '@/lib/orders';

describe('member orders (the web rules, apps/portal/lib/orders.ts)', () => {
  it('reads what an order buys from its lines', () => {
    expect(orderSubject([{ product_kind: 'posting_fee' }])).toBe('posting');
    expect(orderSubject([{ product_kind: 'boost_featured' }])).toBe('boost');
    expect(orderSubject([{ product_kind: 'subscription' }])).toBe('plan');
    expect(orderSubject([])).toBe('posting');
  });

  it('puts what needs the buyer first, then what is being checked, newest first in each', () => {
    const o = (id: string, status: string, day: number) => ({ id, status, created_at: `2026-12-0${day}T00:00:00.000Z` });
    const sorted = sortOrders([o('a', 'confirmed', 5), o('b', 'payment_submitted', 4), o('c', 'awaiting_payment', 1), o('d', 'rejected', 2), o('e', 'expired', 6)]);
    expect(sorted.map((x) => x.id)).toEqual(['d', 'c', 'b', 'e', 'a']);
  });
});
