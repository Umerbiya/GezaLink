import { CONTRACTS } from '@Gezalink/api-client';
import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import { VIEWING_ERROR_MESSAGES, viewingErrorMessage } from '@/lib/viewing-errors';

const USED = Object.keys(CONTRACTS).filter((n) => /^engagement\.\w*Viewings?(Calendar|NoShow)?$/.test(n)) as (keyof typeof CONTRACTS)[];
const GENERIC = new Set(['invalid_input', 'internal_error']);

describe('viewing error copy', () => {
  const codes: string[] = [...new Set(USED.flatMap((name): string[] => [...CONTRACTS[name].errors]))].filter((c) => !GENERIC.has(c)).sort();

  it('covers the ten viewing contracts', () => {
    expect(USED.map(String).sort()).toEqual([
      'engagement.cancelViewing', 'engagement.completeViewing', 'engagement.confirmViewing', 'engagement.declineViewing', 'engagement.getViewing',
      'engagement.getViewingCalendar', 'engagement.listViewings', 'engagement.markViewingNoShow', 'engagement.requestViewing', 'engagement.rescheduleViewing',
    ]);
  });

  it('names every code the viewing contracts can answer', () => {
    expect(codes.filter((c) => !(c in VIEWING_ERROR_MESSAGES))).toEqual([]);
  });

  it.each(codes)('%s has the same English in the map and the catalog, and an Amharic line', (code) => {
    const key = `viewingError.${code}` as MessageKey;
    expect(messages.en[key]).toBe(VIEWING_ERROR_MESSAGES[code]);
    expect(String(messages.am[key]).length).toBeGreaterThan(0);
  });

  it('holds no code that no viewing contract can answer, except the sign-in one', () => {
    expect(Object.keys(VIEWING_ERROR_MESSAGES).filter((c) => !codes.includes(c) && c !== 'unauthenticated' && c !== 'rate_limited')).toEqual([]); // rate_limited is universal (never listed per contract); S7.1 spends the message window
  });

  it('follows the copy guidelines: no exclamation mark, no emoji (both languages)', () => {
    for (const lang of ['en', 'am'] as const) {
      const offending = Object.entries(messages[lang])
        .filter(([key]) => key.startsWith('viewingError.') || key.startsWith('viewing.'))
        .filter(([, text]) => /!/.test(String(text)) || /\p{Extended_Pictographic}/u.test(String(text)))
        .map(([key]) => key);
      expect(offending).toEqual([]);
    }
  });

  it('has an Amharic line for every English viewing string', () => {
    const missing = Object.keys(messages.en).filter((k) => (k.startsWith('viewing.') || k.startsWith('viewingError.')) && !String(messages.am[k as MessageKey] ?? '').length);
    expect(missing).toEqual([]);
  });
});

describe('viewingErrorMessage', () => {
  const en = (key: MessageKey) => messages.en[key] as string;
  const am = (key: MessageKey) => (messages.am[key] ?? messages.en[key]) as string;

  it('answers in the language of the catalog', () => {
    expect(viewingErrorMessage({ message: 'viewing_not_your_turn' }, en)).toBe(VIEWING_ERROR_MESSAGES.viewing_not_your_turn);
    expect(viewingErrorMessage({ message: 'viewing_not_your_turn' }, am)).toBe(messages.am['viewingError.viewing_not_your_turn']);
  });

  it('says so when the network failed, and falls back to one generic line for a code it does not know', () => {
    expect(viewingErrorMessage({ message: 'network_error' }, en)).toBe(en('viewingError.network_error'));
    expect(viewingErrorMessage({ message: 'something_new' }, en)).toBe(en('viewingError.generic'));
    expect(viewingErrorMessage(undefined, en)).toBe(en('viewingError.generic'));
  });
});
