import { describe, expect, it } from '@jest/globals';

import { messages } from '@/i18n/messages';

describe('message catalog', () => {
  it('has exactly the same keys in English and Amharic', () => {
    const en = Object.keys(messages.en).sort();
    const am = Object.keys(messages.am).sort();
    expect(am.filter((k) => !(k in messages.en))).toEqual([]);
    expect(en.filter((k) => !(k in messages.am))).toEqual([]);
  });

  it('no longer speaks of leads or of the retired showing stages', () => {
    const keys = Object.keys(messages.en);
    expect(keys.filter((k) => /stage\.(dispatched|scheduled)\./.test(k))).toEqual([]);
    expect(Object.values(messages.en).filter((v) => /\blead\b/i.test(v))).toEqual([]);
  });
});
