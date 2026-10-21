/**
 * Oct-19 plan P5.7: type and catch debt that P4.8 scoped out. `prisma as any` is already banned
 * by lint; this file records how many `as any` casts and `catch (e: any)` clauses remain in
 * non-test source and fails on any increase. The numbers only go down: when you remove some,
 * lower the constant in the same change (a test fails if you forget, so the ratchet cannot rot).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

const AS_ANY = 95;
const CATCH_ANY = 176;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sources(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

function count(re: RegExp): number {
  let n = 0;
  for (const file of sources(SRC)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      n += line.match(re)?.length ?? 0;
    }
  }
  return n;
}

describe('any ratchet (P5.7)', () => {
  it('`as any` casts only fall', () => {
    const n = count(/\bas any\b/g);
    expect(n, 'a new `as any` was added; use a real type').toBeLessThanOrEqual(AS_ANY);
    expect(n, `lower AS_ANY to ${n}`).toBe(AS_ANY);
  });

  it('`catch (e: any)` clauses only fall', () => {
    const n = count(/catch \(\w+: any\)/g);
    expect(n, 'a new `catch (e: any)` was added; use `unknown`').toBeLessThanOrEqual(CATCH_ANY);
    expect(n, `lower CATCH_ANY to ${n}`).toBe(CATCH_ANY);
  });
});
