import { CONTRACTS } from '@Gezalink/api-client';
import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import { OFFER_ERROR_MESSAGES, offerErrorMessage } from '@/lib/offer-errors';

const USED = Object.keys(CONTRACTS).filter((n) => /^engagement\.\w*Offers?$/.test(n)) as (keyof typeof CONTRACTS)[];
const GENERIC = new Set(['invalid_input', 'internal_error']);

describe('offer error copy', () => {
  const codes: string[] = [...new Set(USED.flatMap((name): string[] => [...CONTRACTS[name].errors]))].filter((c) => !GENERIC.has(c)).sort();

  it('covers the eight offer contracts', () => {
    expect(USED.map(String).sort()).toEqual([
      'engagement.acceptOffer', 'engagement.counterOffer', 'engagement.declineOffer', 'engagement.getOffer',
      'engagement.listOffers', 'engagement.rescindOffer', 'engagement.submitOffer', 'engagement.withdrawOffer',
    ]);
  });

  it('names every code the offer contracts can answer', () => {
    expect(codes.filter((c) => !(c in OFFER_ERROR_MESSAGES))).toEqual([]);
  });

  it.each(codes)('%s has the same English in the map and the catalog, and an Amharic line', (code) => {
    const key = `offerError.${code}` as MessageKey;
    expect(messages.en[key]).toBe(OFFER_ERROR_MESSAGES[code]);
    expect(String(messages.am[key]).length).toBeGreaterThan(0);
  });

  it('holds no code that no offer contract can answer, except the sign-in one', () => {
    expect(Object.keys(OFFER_ERROR_MESSAGES).filter((c) => !codes.includes(c) && c !== 'unauthenticated' && c !== 'rate_limited')).toEqual([]); // rate_limited is universal (never listed per contract); S7.1 spends the message window
  });

  it('follows the copy guidelines: no exclamation mark, no emoji (both languages)', () => {
    for (const lang of ['en', 'am'] as const) {
      const offending = Object.entries(messages[lang])
        .filter(([key]) => key.startsWith('offerError.') || key.startsWith('offer.'))
        .filter(([, text]) => /!/.test(String(text)) || /\p{Extended_Pictographic}/u.test(String(text)))
        .map(([key]) => key);
      expect(offending).toEqual([]);
    }
  });
});

describe('offerErrorMessage', () => {
  const en = (key: MessageKey) => messages.en[key] as string;
  const am = (key: MessageKey) => (messages.am[key] ?? messages.en[key]) as string;

  it('answers in the language of the catalog', () => {
    expect(offerErrorMessage({ message: 'offer_not_your_turn' }, en)).toBe(OFFER_ERROR_MESSAGES.offer_not_your_turn);
    expect(offerErrorMessage({ message: 'offer_not_your_turn' }, am)).toBe(messages.am['offerError.offer_not_your_turn']);
  });

  it('says so when the network failed, and falls back to one generic line for a code it does not know', () => {
    expect(offerErrorMessage({ message: 'network_error' }, en)).toBe(en('offerError.network_error'));
    expect(offerErrorMessage({ message: 'something_new' }, en)).toBe(en('offerError.generic'));
    expect(offerErrorMessage(undefined, en)).toBe(en('offerError.generic'));
  });
});
