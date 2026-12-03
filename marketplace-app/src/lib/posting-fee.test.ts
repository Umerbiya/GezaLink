import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import {
  birr, defaultDuration, ORDER_STATUSES, parsePaidAt, planMessageKey, REJECTION_CODES, SLOT_SOURCES, todayText,
} from '@/lib/posting-fee';

describe('planMessageKey', () => {
  it('names a message for every plan the server can report, and each exists in both languages', () => {
    const keys = [
      ...SLOT_SOURCES.map((s) => planMessageKey('slot', s)),
      planMessageKey('free_window', null),
      planMessageKey('payment', null),
      planMessageKey('awaiting_payment', null),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(messages.en[key]).toBeTruthy();
      expect(messages.am[key]).toBeTruthy();
    }
  });
});

describe('the payment screen copy', () => {
  it('says something about every order status and rejection reason, in both languages, with the same placeholders', () => {
    const keys: MessageKey[] = [
      ...ORDER_STATUSES.flatMap((s) => [`orders.status.${s}.title`, `orders.status.${s}.body`] as MessageKey[]),
      ...REJECTION_CODES.map((r) => `orders.rejectedReason.${r}` as MessageKey),
    ];
    for (const key of keys) {
      expect(messages.en[key]).toBeTruthy();
      expect(messages.am[key]).toBeTruthy();
    }
    const holes = (s: unknown) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(messages.en).filter((k) => k.startsWith('orders.') || k.startsWith('posting.'))) {
      expect(holes(messages.am[key as MessageKey])).toEqual(holes(messages.en[key as MessageKey]));
    }
  });
});

describe('birr and defaultDuration', () => {
  it.each([['1150.00', '1,150'], ['1150.50', '1,150.50'], ['0.00', '0'], ['99999999.99', '99,999,999.99']])('%s -> %s', (a, b) => {
    expect(birr(a)).toBe(b);
  });
  it('preselects the shortest duration, and none when nothing is on sale', () => {
    expect(defaultDuration([{ duration_days: 90 }, { duration_days: 30 }])).toBe(30);
    expect(defaultDuration([])).toBeNull();
  });
});

describe('parsePaidAt (the receipt date a person types)', () => {
  const now = new Date(2026, 11, 7, 9, 30); // 7 Dec 2026, 09:30 on the device's clock

  it('reads a date and a date with a time, as the instant they name on the device clock', () => {
    expect(parsePaidAt('2026-12-05', now)).toBe(new Date(2026, 11, 5, 12, 0).toISOString());
    expect(parsePaidAt('2026-12-05 14:05', now)).toBe(new Date(2026, 11, 5, 14, 5).toISOString());
  });

  it('means "now" by today, because noon may not have come yet', () => {
    expect(parsePaidAt(todayText(now), now)).toBe(now.toISOString());
  });

  it.each(['', 'yesterday', '2026-13-01', '2026-02-30', '05/12/2026', '2026-12-08', '2026-12-07 23:00'])('refuses %j (not a real date, or in the future)', (text) => {
    expect(parsePaidAt(text, now)).toBeNull();
  });
});
