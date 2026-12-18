import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RotatingHint, type SearchHint } from './rotating-hint';

/**
 * The home search box's rotating examples (`home.searchHints`). `RotatingHint` reads exactly one
 * piece of markup, `<em>place</em>`, so the catalog is held to that here, in both languages.
 */

const ROOT = resolve(__dirname, '../..');
type Hints = Record<'sale' | 'rent', SearchHint[]>;
const hintsOf = (locale: string): Hints =>
  JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8')).home.searchHints;

const en = hintsOf('en');
const am = hintsOf('am');

describe('home.searchHints', () => {
  it('has a set for each hero tab, the same length in both languages', () => {
    for (const purpose of ['sale', 'rent'] as const) {
      expect(en[purpose].length).toBeGreaterThan(1);
      expect(am[purpose].length).toBe(en[purpose].length);
    }
  });

  it('uses no markup but one balanced <em> around a place name', () => {
    const bad = [...Object.values(en), ...Object.values(am)]
      .flat()
      .flatMap((h) => [h.full, h.short])
      .filter((h) => {
        const bare = h.replace(/<em>[^<>]+<\/em>/, '');
        return /[<>]/.test(bare) || bare.trim() === '';
      });
    expect(bad).toEqual([]);
  });

  it('gives every hint a short form, no longer than the full one, keeping a place where the full one has it', () => {
    const place = (h: string) => /<em>([^<>]+)<\/em>/.exec(h)?.[1];
    const bad = [...Object.values(en), ...Object.values(am)]
      .flat()
      .filter((h) => !h.short.trim() || h.short.length > h.full.length || (place(h.full) && !place(h.short)))
      .map((h) => h.full);
    expect(bad).toEqual([]);
  });
});

describe('RotatingHint', () => {
  const html = renderToString(createElement(RotatingHint, { hints: en.rent, paused: false }));

  it('renders the first hint in both forms, with the place in the brand colour and no literal tags', () => {
    expect(html).toContain('Find apartments for rent in ');
    expect(html).toContain('Apartments in ');
    expect(html).toMatch(/class="@xs:hidden"/);
    expect(html).toMatch(/class="hidden @xs:inline"/);
    expect(html).toMatch(/<span class="[^"]*text-brand-text[^"]*">Bole<\/span>/);
    expect(html).not.toContain('&lt;em&gt;');
  });

  it('is hidden from assistive technology and lets clicks through to the input', () => {
    expect(html).toMatch(/^<span aria-hidden="true" class="[^"]*pointer-events-none/);
  });
});
