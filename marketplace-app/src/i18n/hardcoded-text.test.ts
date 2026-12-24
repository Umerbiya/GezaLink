import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * dec-23 APP-05: the Account tab, Home and About showed English to an Amharic reader because text was written into the screens. This reads
 * their source and fails on a literal where a person would see it; the words belong in `i18n/`, behind `t()`.
 */

const SCREENS = [
  'app/(tabs)/account.tsx',
  'app/(tabs)/index.tsx',
  'app/about.tsx',
  // the Search tab and what it opens (found on a phone in 5.6)
  'app/(tabs)/search.tsx',
  'components/ui/search-bar.tsx',
  'components/filters-sheet.tsx',
  'components/save-search-sheet.tsx',
  'components/property-card.tsx',
];

/** The brand and its initial are the same in both languages. */
const ALLOWED = new Set(['Gezalink', 'G', 'Gezalink · v0.1.0']);

const PATTERNS = [
  /\b(?:label|hint|title|text|accessibilityLabel|accessibilityHint|alt|placeholder|description)\s*[:=]\s*['"`]([^'"`]*[A-Za-z][^'"`]*)['"`]/g,
  /\bAlert\.alert\(\s*['"`]([^'"`]+)['"`]/g,
  /:\s*['"`]([A-Z][^'"`]*\s[^'"`]*)['"`]/g, // a ternary arm or a value that is a sentence
  />[ \t]*\n?[ \t]*([A-Z][^<>{}\n]*)[ \t]*\n?[ \t]*<\//g, // JSX text
  /`\$\{[^}]+\}\s+([a-z]+)`/g, // `${n} saved`
];

describe('no hard-coded text on the Account tab, Home, About and Search', () => {
  it.each(SCREENS)('%s', (file) => {
    const source = readFileSync(join(__dirname, '..', file), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    const found = PATTERNS.flatMap((p) => [...source.matchAll(p)].map((m) => m[1].trim())).filter((s) => !ALLOWED.has(s));
    expect([...new Set(found)]).toEqual([]);
  });
});
