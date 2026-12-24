import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

/**
 * The two screens that offered something paid without asking the flags. Jest here runs in node and renders no screen, so this reads the
 * source: each must use the shared rule of `app-flags.ts` (which `app-flags.test.ts` covers).
 */
const read = (file: string): string => readFileSync(join(__dirname, '..', file), 'utf8');

describe('paid entry points ask the flags', () => {
  it('the analytics "See plans" prompt is drawn only while plans are on sale', () => {
    const src = read('components/lister/listing-analytics.tsx');
    expect(src).toContain('const plansOn = plansOpen(useFlags());');
    expect(src).toMatch(/\) : plansOn \? \(\s*<Pressable[^>]*onPress=\{onSeePlans\}/);
  });

  it('the boost screen draws no spend or buy button unless boosts are on sale', () => {
    const src = read('app/my-listings/[id]/boost.tsx');
    expect(src).toContain('const offered = boostOffered(useFlags());');
    expect(src).toContain('{plan && offered && plan.boostable');
  });
});
