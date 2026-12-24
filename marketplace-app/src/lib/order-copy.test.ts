import { describe, expect, it } from '@jest/globals';

import { orderBodyKey, orderTitleKey } from './orders';

describe('the payment screen says what was bought (dec-23 5.6)', () => {
  it('heads a plan or boost order as such, not as a posting fee', () => {
    expect(orderTitleKey('posting')).toBe('orders.title');
    expect(orderTitleKey('plan')).toBe('orders.titlePlan');
    expect(orderTitleKey('boost')).toBe('orders.titleBoost');
  });

  it('never tells a plan or boost buyer about a listing in review', () => {
    expect(orderBodyKey('posting', 'confirmed')).toBe('orders.status.confirmed.body');
    for (const status of ['confirmed', 'rejected', 'expired', 'cancelled'] as const) {
      expect(orderBodyKey('plan', status)).toBe(`orders.status.${status}.bodyPlan`);
      expect(orderBodyKey('boost', status)).toBe(`orders.status.${status}.bodyBoost`);
    }
    expect(orderBodyKey('plan', 'awaiting_payment')).toBe('orders.status.awaiting_payment.body');
  });
});
