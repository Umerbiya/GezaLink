import { CONTRACTS } from '@Gezalink/api-client';
import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import { CHAT_ERROR_MESSAGES, chatErrorMessage } from '@/lib/chat-errors';

// The offer contracts (S5.2) have their own copy map: `offer-errors.ts`.
const USED = Object.keys(CONTRACTS).filter((n) => n.startsWith('engagement.') && !/(Offers?|Viewings?(Calendar|NoShow)?)$/.test(n)) as (keyof typeof CONTRACTS)[];
// `invalid_input` is a bug in the app and `internal_error` is not the person's doing: they get the generic line.
const GENERIC = new Set(['invalid_input', 'internal_error']);

describe('chat error copy', () => {
  const codes: string[] = [...new Set(USED.flatMap((name): string[] => [...CONTRACTS[name].errors, 'rate_limited']))].filter((c) => !GENERIC.has(c)).sort();

  it('names every code the engagement contracts can answer', () => {
    expect(USED.length).toBeGreaterThan(10);
    expect(codes.filter((c) => !(c in CHAT_ERROR_MESSAGES))).toEqual([]);
  });

  it.each(codes)('%s has the same English in the map and the catalog, and an Amharic line', (code) => {
    const key = `chatError.${code}` as MessageKey;
    expect(messages.en[key]).toBe(CHAT_ERROR_MESSAGES[code]);
    expect(String(messages.am[key]).length).toBeGreaterThan(0);
  });

  it('holds no code that no contract can answer, except the sign-in one', () => {
    expect(Object.keys(CHAT_ERROR_MESSAGES).filter((c) => !codes.includes(c) && c !== 'unauthenticated')).toEqual([]);
  });

  it('follows the copy guidelines: sentence case, no exclamation mark, no emoji', () => {
    for (const text of Object.values(CHAT_ERROR_MESSAGES)) {
      expect(text).not.toMatch(/!/);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(text[0]).toBe(text[0]!.toUpperCase());
    }
  });
});

describe('chatErrorMessage', () => {
  const en = (key: MessageKey) => messages.en[key] as string;
  const am = (key: MessageKey) => (messages.am[key] ?? messages.en[key]) as string;

  it('answers in the language of the catalog', () => {
    expect(chatErrorMessage({ message: 'conversation_blocked' }, en)).toBe("You can't reply to this conversation.");
    expect(chatErrorMessage({ message: 'conversation_blocked' }, am)).toBe(messages.am['chatError.conversation_blocked']);
  });

  it('says so when the network failed, and falls back to one generic line for a code it does not know', () => {
    expect(chatErrorMessage({ message: 'network_error' }, en)).toBe(en('chatError.network_error'));
    expect(chatErrorMessage({ message: 'something_new' }, en)).toBe(en('chatError.generic'));
    expect(chatErrorMessage(undefined, en)).toBe(en('chatError.generic'));
  });
});
