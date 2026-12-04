import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Keeps the Amharic catalog honest (docs/UI/public_web/audit.md C-05).
 *
 * `messages/en.json` and `messages/am.json` hold only the public marketplace namespaces (the admin
 * dashboard is English-only and has no catalog), so every key is covered. The test asserts:
 *   1. both catalogs expose the same keys,
 *   2. every `am` string contains Ethiopic script (U+1200-U+137F) unless it is on the allow-list,
 *   3. the allow-list holds no key that already has a translation, and
 *   4. ICU placeholders match between the two languages.
 */

const ROOT = resolve(__dirname, '../../..');
type Tree = { [k: string]: string | Tree };

const read = (locale: string): Tree => JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8'));

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix + k;
    if (typeof v === 'string') out[key] = v;
    else Object.assign(out, flatten(v, `${key}.`));
  }
  return out;
}

const en = flatten(read('en'));
const am = flatten(read('am'));

const ETHIOPIC = /[ሀ-፿]/;

/**
 * Values that are legitimately Latin in Amharic: input placeholders (example data), brand names, and a
 * pure-placeholder template. Anything else must be translated; do not add prose here.
 */
const ALLOW_LATIN = new Set([
  'auth.phonePlaceholder',
  'auth.emailPlaceholder',
  'auth.otpPlaceholder',
  'profileForm.emailPlaceholder',
  'appointments.detail.whatsapp',
  'appointments.detail.telegram',
  // S5.5: each language is named in its own script, so the English option reads "English" in the Amharic catalog too.
  'notificationPrefs.locales.en',
]);

/** `{name}` and the `{count, plural, …}` argument heads; the words around them are free to change. */
function placeholders(value: string): string[] {
  const names = new Set<string>();
  for (const m of value.matchAll(/\{\s*([A-Za-z_][\w]*)\s*[,}]/g)) names.add(m[1]);
  return [...names].sort();
}

describe('am catalog parity', () => {
  it('en and am expose the same keys in every namespace', () => {
    const missing = Object.keys(en).filter((k) => !(k in am));
    const extra = Object.keys(am).filter((k) => !(k in en));
    expect({ missing, extra }).toEqual({ missing: [], extra: [] });
  });

  it('every am value contains Ethiopic script or is allow-listed', () => {
    const untranslated = Object.entries(am)
      .filter(([k, v]) => !ETHIOPIC.test(v) && !ALLOW_LATIN.has(k))
      .map(([k, v]) => `${k}: ${v}`);
    expect(untranslated).toEqual([]);
  });

  it('the allow-list contains no key that already has an Ethiopic translation', () => {
    const stale = [...ALLOW_LATIN].filter((k) => !(k in am) || ETHIOPIC.test(am[k]));
    expect(stale).toEqual([]);
  });

  it('ICU placeholders match between en and am for every key', () => {
    const mismatched = Object.keys(en)
      .filter((k) => k in am && placeholders(en[k]).join() !== placeholders(am[k]).join())
      .map((k) => `${k}: ${placeholders(en[k])} vs ${placeholders(am[k])}`);
    expect(mismatched).toEqual([]);
  });
});
