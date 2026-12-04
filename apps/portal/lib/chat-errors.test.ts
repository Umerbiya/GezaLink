import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACT_NAMES, contracts } from '@Gezalink/core-sdk/contracts';
import { describe, expect, it } from 'vitest';

import { CHAT_ERROR_CODES, chatErrorKey } from './chat-errors';

const msgs = (l: string) => JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${l}.json`), 'utf8'));
const ENGAGEMENT = CONTRACT_NAMES.filter((n) => n.startsWith('engagement.') && !/(Offers?|Viewings?(Calendar|NoShow)?)$/.test(n));
const GENERIC = new Set(['invalid_input', 'internal_error']);

describe('chatErrorKey', () => {
  it('maps a known code to its own copy and anything else to the generic line', () => {
    expect(chatErrorKey({ code: 'CONFLICT', message: 'conversation_closed' })).toBe('inbox.errors.conversation_closed');
    expect(chatErrorKey({ code: 'UNAUTHENTICATED', message: 'You are not signed in.' })).toBe('inbox.errors.unauthenticated');
    expect(chatErrorKey({ code: 'INTERNAL', message: 'boom' })).toBe('inbox.errors.generic');
    expect(chatErrorKey(null)).toBe('inbox.errors.generic');
  });

  it('names every code an engagement contract can answer', () => {
    const codes = [...new Set(ENGAGEMENT.flatMap((n) => [...contracts[n].errors, 'rate_limited']))].filter((c) => !GENERIC.has(c));
    expect(codes.filter((c) => !CHAT_ERROR_CODES.includes(c))).toEqual([]);
  });

  it.each(['en', 'am'])('has copy in %s for every code, and the chat rules of the copy guidelines hold', (l) => {
    const errors = msgs(l).inbox.errors as Record<string, string>;
    for (const c of [...CHAT_ERROR_CODES, 'generic']) {
      expect(errors[c], c).toBeTruthy();
      expect(errors[c], c).not.toMatch(/!/);
      expect(errors[c], c).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});
