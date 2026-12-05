import { describe, expect, it } from '@jest/globals';

import { messages } from '@/i18n/messages';

/** Values that are legitimately Latin in Amharic: a language's own name, a brand, a URL. Anything else is translated. */
const ALLOW_LATIN = new Set<string>([
  'common.english', // each language is named in its own script
  'listing.whatsapp',
  'listing.telegram',
  'listing.whatsappGezaLink',
  'listing.telegramGezaLink',
  'offer.event.bySystem', // the brand as the actor of an automatic decision
  'agency.slugHint', // a URL
]);

/** `{name}` and the `{count, plural, …}` argument heads; the words around them are free to change. */
function placeholders(value: string): string[] {
  const names = new Set<string>();
  for (const m of value.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)) names.add(m[1]);
  return [...names].sort();
}

describe('message catalog', () => {
  it('has exactly the same keys in English and Amharic', () => {
    const en = Object.keys(messages.en).sort();
    const am = Object.keys(messages.am).sort();
    expect(am.filter((k) => !(k in messages.en))).toEqual([]);
    expect(en.filter((k) => !(k in messages.am))).toEqual([]);
  });

  it('every Amharic value contains Ethiopic script or is allow-listed', () => {
    const am = messages.am as Record<string, string>;
    const untranslated = Object.entries(am)
      .filter(([k, v]) => !/[ሀ-፿]/.test(v) && !ALLOW_LATIN.has(k))
      .map(([k, v]) => `${k}: ${v}`);
    expect(untranslated).toEqual([]);
  });

  it('the allow-list holds no key that already has an Ethiopic translation', () => {
    const am = messages.am as Record<string, string>;
    expect([...ALLOW_LATIN].filter((k) => !(k in am) || /[ሀ-፿]/.test(am[k]))).toEqual([]);
  });

  it('{placeholders} match between English and Amharic for every key', () => {
    const en = messages.en as Record<string, string>;
    const am = messages.am as Record<string, string>;
    const mismatched = Object.keys(en)
      .filter((k) => k in am && placeholders(en[k]).join() !== placeholders(am[k]).join())
      .map((k) => `${k}: ${placeholders(en[k])} vs ${placeholders(am[k])}`);
    expect(mismatched).toEqual([]);
  });

  it('no longer speaks of leads or of the retired showing stages', () => {
    const keys = Object.keys(messages.en);
    expect(keys.filter((k) => /stage\.(dispatched|scheduled)\./.test(k))).toEqual([]);
    expect(Object.values(messages.en).filter((v) => /\blead\b/i.test(v))).toEqual([]);
  });
});
