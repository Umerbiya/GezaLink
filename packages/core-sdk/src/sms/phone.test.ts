import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeEthiopianPhone, normalizeMsisdn } from './phone';

const fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('../__fixtures__/msisdn.json', import.meta.url)), 'utf8'),
) as { cases: Array<{ input: string | null; expected: string | null }> };

describe('normalizeMsisdn', () => {
  it("strips '+' from E.164", () => {
    expect(normalizeMsisdn('+251911639555')).toBe('251911639555');
  });

  it('passes through a bare international number', () => {
    expect(normalizeMsisdn('251911639555')).toBe('251911639555');
  });

  it('promotes a local leading 0 to 251', () => {
    expect(normalizeMsisdn('0911639555')).toBe('251911639555');
  });

  it('prefixes a bare 9XXXXXXXX with 251', () => {
    expect(normalizeMsisdn('911639555')).toBe('251911639555');
  });

  it('strips spaces and dashes', () => {
    expect(normalizeMsisdn('+251 911-639-555')).toBe('251911639555');
    expect(normalizeMsisdn('0911 639 555')).toBe('251911639555');
    expect(normalizeMsisdn('251-911-639-555')).toBe('251911639555');
  });
});

// The parity contract with SQL public._normalize_phone: packages/api's
// sql-core.db.test.ts runs the very same fixture against the database.
describe('normalizeEthiopianPhone (shared fixture with SQL _normalize_phone)', () => {
  it.each(fixture.cases)('$input -> $expected', ({ input, expected }) => {
    expect(normalizeEthiopianPhone(input)).toBe(expected);
  });

  it('only ever returns the stored form that ck_phone_normalized accepts', () => {
    for (const { input } of fixture.cases) {
      const out = normalizeEthiopianPhone(input);
      if (out !== null) expect(out).toMatch(/^\+251[0-9]{9}$/);
    }
  });
});
