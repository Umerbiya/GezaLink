import { describe, expect, it } from 'vitest';

import am from '../messages/am.json';
import en from '../messages/en.json';
import {
  birr, defaultDuration, errorCopyKey, PAYABLE_STATUSES, PAYMENT_ERROR_CODES, planMessageKey, POSTING_ERROR_CODES, SLOT_SOURCES,
} from './posting-fee';

const MESSAGES = { en, am } as const;

const at = (obj: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);

describe('planMessageKey', () => {
  it('names a message for every plan the service can report, and each exists in both languages', () => {
    const keys = [
      ...SLOT_SOURCES.map((s) => planMessageKey('slot', s)),
      planMessageKey('free_window', null),
      planMessageKey('payment', null),
      planMessageKey('awaiting_payment', null),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    for (const lang of ['en', 'am'] as const) {
      for (const k of keys) expect(typeof at(MESSAGES[lang].posting, k), `${lang} posting.${k}`).toBe('string');
    }
  });
});

describe('birr', () => {
  it.each([['1150.00', '1,150'], ['1150.50', '1,150.50'], ['0.00', '0'], ['99999999.99', '99,999,999.99'], ['25', '25']])('%s -> %s', (a, b) => {
    expect(birr(a)).toBe(b);
  });
});

describe('defaultDuration', () => {
  it('is the shortest on offer, and null when nothing is', () => {
    expect(defaultDuration([{ duration_days: 90 }, { duration_days: 30 }, { duration_days: 60 }])).toBe(30);
    expect(defaultDuration([])).toBeNull();
  });
});

describe('error copy', () => {
  it('has copy in both languages for every code the posting screens and the payment page can see', () => {
    for (const lang of ['en', 'am'] as const) {
      for (const code of POSTING_ERROR_CODES) expect(typeof at(MESSAGES[lang].posting, `errors.${code}`), `${lang} posting.errors.${code}`).toBe('string');
      for (const code of PAYMENT_ERROR_CODES) expect(typeof at(MESSAGES[lang].payment, `errors.${code}`), `${lang} payment.errors.${code}`).toBe('string');
    }
  });

  it('falls back to the generic line for a code with no copy of its own', () => {
    expect(errorCopyKey('posting', { code: 'CONFLICT', message: 'duration_required' })).toBe('errors.duration_required');
    expect(errorCopyKey('posting', { code: 'CONFLICT', message: 'something_new' })).toBe('errors.generic');
    expect(errorCopyKey('payment', { code: 'UNAUTHENTICATED' })).toBe('errors.UNAUTHENTICATED');
    expect(errorCopyKey('payment', null)).toBe('errors.generic');
  });
});

describe('the payment page copy', () => {
  it('says something about every order status and every rejection reason, in both languages, with the same placeholders', () => {
    const statuses = ['awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded'];
    const reasons = ['amount_mismatch', 'reference_missing', 'unreadable_receipt', 'not_received', 'duplicate_receipt', 'other'];
    const holes = (s: unknown): string[] => [...String(s).matchAll(/\{(\w+)/g)].map((m) => m[1]!).sort();
    for (const lang of ['en', 'am'] as const) {
      for (const s of statuses) {
        expect(typeof at(MESSAGES[lang].payment, `status.${s}.title`)).toBe('string');
        expect(typeof at(MESSAGES[lang].payment, `status.${s}.body`)).toBe('string');
      }
      for (const r of reasons) expect(typeof at(MESSAGES[lang].payment, `rejectedReason.${r}`)).toBe('string');
    }
    // a placeholder the Amharic drops or invents is a runtime error in one language only
    const walk = (a: unknown, b: unknown, path: string): void => {
      if (typeof a === 'string') return expect(holes(b), path).toEqual(holes(a));
      for (const k of Object.keys(a as object)) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    };
    walk(en.posting, am.posting, 'posting');
    walk(en.payment, am.payment, 'payment');
  });

  it('lets the buyer pay and replace a receipt exactly while the order is open (the service refuses the rest)', () => {
    expect([...PAYABLE_STATUSES]).toEqual(['awaiting_payment', 'payment_submitted', 'rejected']);
  });
});
