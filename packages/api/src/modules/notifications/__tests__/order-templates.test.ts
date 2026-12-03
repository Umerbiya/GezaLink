/**
 * S4.4: the buyer's order notices (`order.confirmed`, `.rejected`, `.refunded`, `.expired`, `.reminder`), in both languages. The same
 * copy rules as the listing notices (sentence case, no exclamation mark, no emoji, no shouting, a deep link), except that an order has
 * no title of its own: the six-character reference is what the notice names, and it is an identifier, so it is exempt from the
 * all-caps rule.
 */
import { describe, expect, it } from 'vitest';

import { ORDER_REJECTION_REASONS } from '../../billing/rules';
import { isNotificationKey, NOTIFICATION_LOCALES, ORDER_NOTIFICATION_KEYS, renderNotification, type NotificationLocale } from '../templates';

const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const REF = 'K7M4QX';

const CASES: { key: string; vars: Record<string, unknown>; label: string }[] = [
  { key: 'order.confirmed', vars: { reference: REF, reason_code: null }, label: 'confirmed' },
  ...ORDER_REJECTION_REASONS.map((code) => ({ key: 'order.rejected', vars: { reference: REF, reason_code: code }, label: `rejected: ${code}` })),
  { key: 'order.rejected', vars: { reference: REF, reason_code: 'something Finance typed' }, label: 'rejected: free text falls back to the general clause' },
  { key: 'order.rejected', vars: { reference: REF, reason_code: null }, label: 'rejected: no code' },
  { key: 'order.refunded', vars: { reference: REF }, label: 'refunded' },
  { key: 'order.expired', vars: { reference: REF }, label: 'expired' },
  { key: 'order.reminder', vars: { reference: REF, expires_at: '2026-12-10T10:00:00.000Z' }, label: 'reminder' },
];

const EMOJI = /\p{Extended_Pictographic}/u;
const SHOUTING = /\b[A-Z]{3,}\b/;

describe('the registry', () => {
  it('knows the five order keys', () => {
    expect([...ORDER_NOTIFICATION_KEYS]).toEqual(['order.confirmed', 'order.rejected', 'order.refunded', 'order.expired', 'order.reminder']);
    for (const key of ORDER_NOTIFICATION_KEYS) expect(isNotificationKey(key)).toBe(true);
  });

  it('covers every notice `_move_order` and the order-expiry cron queue', () => {
    // `_move_order` queues `order.<status>` for confirmed, rejected and refunded only; `_expire_orders` queues `order.expired` and
    // `_remind_order_expiry` queues `order.reminder`. A key with no template is retried and parked, so each one needs copy.
    for (const key of ['order.confirmed', 'order.rejected', 'order.refunded', 'order.expired', 'order.reminder']) expect(isNotificationKey(key)).toBe(true);
    for (const key of ['order.payment_submitted', 'order.cancelled']) expect(isNotificationKey(key)).toBe(false);
  });
});

describe.each(NOTIFICATION_LOCALES)('copy rules (%s)', (locale: NotificationLocale) => {
  it.each(CASES)('$label', ({ key, vars }) => {
    const n = renderNotification(key, locale, vars, ID);
    for (const text of [n.title, n.body]) {
      const prose = text.replaceAll(REF, '0');
      expect(prose).not.toMatch(/[!！]/);
      expect(prose).not.toMatch(EMOJI);
      expect(prose).not.toMatch(SHOUTING);
      expect(prose).not.toMatch(/\s{2,}/);
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/undefined|null|\{|\}/);
    }
    expect(n.body).toContain(REF);
    expect(n.deep_link).toBe(`/orders/${ID}`);
    expect(n.title.length).toBeGreaterThan(8);
    expect(n.title.length).toBeLessThanOrEqual(40);
    expect(n.body.length).toBeLessThanOrEqual(400);
  });
});

describe('amharic', () => {
  it.each(CASES)('is in Ethiopic script with nothing of the English template left: $label', ({ key, vars }) => {
    const n = renderNotification(key, 'am', vars, ID);
    for (const text of [n.title, n.body]) {
      const rest = text.replaceAll(REF, '');
      expect(rest).not.toMatch(/[A-Za-z]/);
      expect(rest).toMatch(/[ሀ-፿]/);
    }
  });

  it('says a different thing from the English for every key', () => {
    for (const { key, vars } of CASES) {
      expect(renderNotification(key, 'am', vars, ID).body).not.toBe(renderNotification(key, 'en', vars, ID).body);
    }
  });
});

describe('what the buyer is told', () => {
  it('names the reason of a rejection and tells them what to do next', () => {
    const n = renderNotification('order.rejected', 'en', { reference: REF, reason_code: 'amount_mismatch' }, ID);
    expect(n.body).toBe(`We could not accept the receipt for order ${REF} because the amount does not match the order total. Open the order and upload a new receipt.`);
  });

  it('reads a rejection that has no usable code as a problem with the receipt', () => {
    expect(renderNotification('order.rejected', 'en', { reference: REF, reason_code: 'free text' }, ID).body).toContain('because of a problem with the receipt');
  });
});

describe('validation', () => {
  it.each([
    ['order.confirmed', {}],
    ['order.confirmed', { reference: '   ' }],
    ['order.rejected', { reason_code: 'amount_mismatch' }],
    ['order.expired', { reference: 42 }],
  ])('refuses incomplete variables: %s %j', (key, vars) => {
    for (const locale of NOTIFICATION_LOCALES) expect(() => renderNotification(key, locale, vars, ID)).toThrow();
  });
});
