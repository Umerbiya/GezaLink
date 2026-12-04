import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACT_NAMES, contracts } from '@Gezalink/core-sdk/contracts';
import { describe, expect, it } from 'vitest';

import { etb, lastMoveInDate, OFFER_CONTRACT_NAME, OFFER_ERROR_CODES, offerErrorKey, todayInAddis } from './offers';

const msgs = (l: string) => JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${l}.json`), 'utf8'));
const OFFERS = CONTRACT_NAMES.filter((n) => OFFER_CONTRACT_NAME.test(n));
const GENERIC = new Set(['invalid_input', 'internal_error']);

describe('offerErrorKey', () => {
  it('maps a known code to its own copy and anything else to the generic line', () => {
    expect(offerErrorKey({ code: 'CONFLICT', message: 'offer_not_your_turn' })).toBe('offers.errors.offer_not_your_turn');
    expect(offerErrorKey({ code: 'UNAUTHENTICATED', message: 'You are not signed in.' })).toBe('offers.errors.unauthenticated');
    expect(offerErrorKey({ code: 'INTERNAL', message: 'boom' })).toBe('offers.errors.generic');
    expect(offerErrorKey(null)).toBe('offers.errors.generic');
  });

  it('covers the eight offer contracts, and no other', () => {
    expect([...OFFERS].sort()).toEqual([
      'engagement.acceptOffer', 'engagement.counterOffer', 'engagement.declineOffer', 'engagement.getOffer',
      'engagement.listOffers', 'engagement.rescindOffer', 'engagement.submitOffer', 'engagement.withdrawOffer',
    ]);
  });

  it('names every code an offer contract can answer', () => {
    const codes = [...new Set(OFFERS.flatMap((n) => [...contracts[n as keyof typeof contracts].errors]))].filter((c) => !GENERIC.has(c));
    expect(codes.filter((c) => !OFFER_ERROR_CODES.includes(c))).toEqual([]);
  });

  it.each(['en', 'am'])('has copy in %s for every code, and the copy guidelines hold (no exclamation mark, no emoji)', (l) => {
    const errors = msgs(l).offers.errors as Record<string, string>;
    for (const c of [...OFFER_ERROR_CODES, 'generic']) {
      expect(errors[c], c).toBeTruthy();
      expect(errors[c], c).not.toMatch(/!/);
      expect(errors[c], c).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe('formatting', () => {
  it('groups thousands and drops a whole-birr .00', () => {
    expect(etb('12000.00')).toBe('12,000');
    expect(etb('1150.50')).toBe('1,150.50');
    expect(etb('4500000.00')).toBe('4,500,000');
    expect(etb('0.00')).toBe('0');
  });
  it('reads the day in Addis Ababa (UTC+3), not in UTC', () => {
    expect(todayInAddis(new Date('2026-12-04T22:30:00Z'))).toBe('2026-12-05');
    expect(todayInAddis(new Date('2026-12-04T20:59:00Z'))).toBe('2026-12-04');
  });
  it('a move-in date may be at most 366 days out', () => {
    expect(lastMoveInDate('2026-12-04')).toBe('2027-12-05');
  });
});
