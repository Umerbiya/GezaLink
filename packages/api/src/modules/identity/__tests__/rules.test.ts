/**
 * S3.4: the pure rules of verification: which account may submit which kind, the accepted documents (Q5), evidence keys, the
 * name comparison a moderator reads, and the date helpers. No database.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ACCOUNT_TYPES_FOR_KIND,
  bestNameMatch,
  compareNames,
  daysUntil,
  DOCUMENT_TYPES,
  evidencePrefix,
  EVIDENCE_LIMITS,
  extensionFor,
  isEvidenceKeyOf,
  isSubmittableKind,
  MAX_EVIDENCE_BYTES,
  normalizeName,
  parseDay,
  REJECTION_REASONS,
  REVOCATION_REASONS,
  SYSTEM_REASONS,
  today,
} from '../rules';

const ME = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const OTHER = '11111111-2222-4333-8444-555555555555';

describe('what each kind needs', () => {
  it('lets an individual (or someone who has not listed yet) submit an ID, and only an agency a licence', () => {
    expect(ACCOUNT_TYPES_FOR_KIND.identity).toEqual(['individual', 'none']);
    expect(ACCOUNT_TYPES_FOR_KIND.business_license).toEqual(['agency']);
  });

  it('accepts the four ID documents of decision Q5 and the trade licence', () => {
    expect(DOCUMENT_TYPES.identity).toEqual(['national_id', 'fayda', 'passport', 'driving_licence']);
    expect(DOCUMENT_TYPES.business_license).toEqual(['trade_license']);
  });

  it('never lets the phone kind be submitted', () => {
    expect(isSubmittableKind('identity')).toBe(true);
    expect(isSubmittableKind('business_license')).toBe(true);
    expect(isSubmittableKind('phone')).toBe(false);
    expect(isSubmittableKind('admin')).toBe(false);
  });

  it('allows 1-3 photos for an ID and 1-2 pages for a licence', () => {
    expect(EVIDENCE_LIMITS.identity).toEqual({ min: 1, max: 3 });
    expect(EVIDENCE_LIMITS.business_license).toEqual({ min: 1, max: 2 });
  });

  it('keeps the moderator reason codes snake_case, `other` last, and apart from the system reasons', () => {
    for (const code of [...REJECTION_REASONS, ...REVOCATION_REASONS, ...SYSTEM_REASONS]) expect(code).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(REJECTION_REASONS.at(-1)).toBe('other');
    expect(REVOCATION_REASONS.at(-1)).toBe('other');
    for (const sys of SYSTEM_REASONS) {
      expect(REJECTION_REASONS as readonly string[]).not.toContain(sys);
      expect(REVOCATION_REASONS as readonly string[]).not.toContain(sys);
    }
  });
});

describe('evidence keys', () => {
  it('sit under the profile\'s own prefix', () => {
    expect(evidencePrefix(ME)).toBe(`verifications/${ME}/`);
    expect(isEvidenceKeyOf(ME, `verifications/${ME}/0f5c.jpg`)).toBe(true);
    expect(isEvidenceKeyOf(ME, `verifications/${ME}/a-b_c.1.pdf`)).toBe(true);
  });

  it.each([
    ['another profile', `verifications/${OTHER}/0f5c.jpg`],
    ['the public bucket', `listings/${ME}/0f5c.jpg`],
    ['a path trick', `verifications/${ME}/../${OTHER}/x.jpg`],
    ['a nested folder', `verifications/${ME}/a/b.jpg`],
    ['no file name', `verifications/${ME}/`],
    ['the prefix without the slash', `verifications/${ME}x.jpg`],
    ['a leading dot', `verifications/${ME}/.hidden`],
    ['a url', 'https://evil.example/x.jpg'],
  ])('refuses %s', (_name, key) => {
    expect(isEvidenceKeyOf(ME, key)).toBe(false);
  });

  it('maps content types to extensions and refuses anything else', () => {
    expect(extensionFor('image/jpeg')).toBe('jpg');
    expect(extensionFor('image/png')).toBe('png');
    expect(extensionFor('image/webp')).toBe('webp');
    expect(extensionFor('application/pdf')).toBe('pdf');
    expect(extensionFor('image/svg+xml')).toBeNull();
    expect(extensionFor('text/html')).toBeNull();
  });
});

describe('normalizeName', () => {
  it('folds case, accents, punctuation and spacing', () => {
    expect(normalizeName('  Abebe   K. Béla ')).toBe('abebe k bela');
    expect(normalizeName("O'Brien-Smith")).toBe('o brien smith');
  });

  it('keeps Ethiopic letters', () => {
    expect(normalizeName('አበበ ከበደ')).toBe('አበበ ከበደ');
  });
});

describe('compareNames', () => {
  it.each([
    ['the same words', 'Abebe Kebede Tadesse', 'Abebe Kebede Tadesse', 'match'],
    ['another order', 'Kebede Abebe Tadesse', 'Abebe Kebede Tadesse', 'match'],
    ['another case and spacing', 'ABEBE  kebede', 'Abebe Kebede', 'match'],
    ['a missing grandfather name', 'Abebe Kebede', 'Abebe Kebede Tadesse', 'partial'],
    ['an initial instead of a name', 'Abebe K', 'Abebe Kebede', 'partial'],
    ['nothing in common', 'Almaz Worku', 'Abebe Kebede', 'mismatch'],
    ['Ethiopic against Ethiopic', 'አበበ ከበደ', 'አበበ ከበደ', 'match'],
    ['Ethiopic against Latin', 'አበበ ከበደ', 'Abebe Kebede', 'mismatch'],
  ] as const)('%s', (_name, a, b, expected) => {
    expect(compareNames(a, b)).toBe(expected);
  });

  it.each([
    ['empty on the document', '', 'Abebe', 'unknown'],
    ['empty on the account', 'Abebe', '', 'unknown'],
    ['nothing at all', null, undefined, 'unknown'],
    ['only punctuation', '...', 'Abebe', 'unknown'],
  ] as const)('is unknown for %s', (_name, a, b, expected) => {
    expect(compareNames(a, b)).toBe(expected);
  });

  it('ignores company suffixes only for a business name', () => {
    expect(compareNames('Abebe Real Estate PLC', 'Abebe Real Estate', { business: true })).toBe('match');
    expect(compareNames('Abebe Real Estate PLC', 'Abebe Real Estate')).toBe('partial');
    // a shared suffix alone is no match: 'PLC' proves nothing about who the business is
    expect(compareNames('Real Estate PLC', 'Property PLC', { business: true })).toBe('mismatch');
    expect(compareNames('Real Estate PLC', 'Property PLC')).toBe('partial');
  });

  it('is symmetric', () => {
    expect(compareNames('Abebe Kebede', 'Abebe Kebede Tadesse')).toBe(compareNames('Abebe Kebede Tadesse', 'Abebe Kebede'));
  });
});

describe('bestNameMatch', () => {
  it('takes the best of the candidates', () => {
    expect(bestNameMatch('Abebe Kebede', [{ name: 'Almaz' }, { name: 'Abebe Kebede' }])).toBe('match');
    expect(bestNameMatch('Abebe Kebede', [{ name: 'Almaz' }, { name: 'Abebe Tadesse' }])).toBe('partial');
    expect(bestNameMatch('Abebe Kebede', [{ name: 'Almaz' }, { name: null }])).toBe('mismatch');
    expect(bestNameMatch('Abebe Kebede', [{ name: null }])).toBe('unknown');
    expect(bestNameMatch('Abebe Kebede', [])).toBe('unknown');
  });
});

describe('dates', () => {
  it('parses a real calendar day and nothing else', () => {
    expect(parseDay('2027-03-01')?.toISOString()).toBe('2027-03-01T00:00:00.000Z');
    for (const bad of ['2027-02-31', '2027-13-01', '27-03-01', '2027/03/01', '2027-3-1', '', null, undefined, 'tomorrow']) {
      expect(parseDay(bad as string | null | undefined), String(bad)).toBeNull();
    }
  });

  it('takes the UTC calendar day of an instant', () => {
    expect(today(new Date('2026-12-02T23:59:59Z')).toISOString()).toBe('2026-12-02T00:00:00.000Z');
    expect(today(new Date('2026-12-03T00:00:00Z')).toISOString()).toBe('2026-12-03T00:00:00.000Z');
  });

  it('counts whole days to an end date, negative once passed', () => {
    const now = new Date('2026-12-02T15:00:00Z');
    expect(daysUntil(parseDay('2026-12-02')!, now)).toBe(0);
    expect(daysUntil(parseDay('2026-12-09')!, now)).toBe(7);
    expect(daysUntil(parseDay('2027-01-01')!, now)).toBe(30);
    expect(daysUntil(parseDay('2026-12-01')!, now)).toBe(-1);
  });
});

// marketplace-app restates these in `src/lib/verification.ts` (it cannot import the server) and its jest suite reads the same
// fixture, so the submit screens can never offer a document or a photo count the service refuses.
describe('verification rules: parity with the app (core-sdk __fixtures__/verification-rules.json)', () => {
  const fixture = JSON.parse(
    readFileSync(join(__dirname, '../../../../../core-sdk/src/__fixtures__/verification-rules.json'), 'utf8'),
  ) as {
    documentTypes: Record<string, string[]>;
    evidenceLimits: Record<string, { min: number; max: number }>;
    accountTypesForKind: Record<string, string[]>;
    maxEvidenceBytes: number;
  };

  it('holds the same document types, photo counts, account types and size limit', () => {
    expect(fixture.documentTypes).toEqual(DOCUMENT_TYPES);
    expect(fixture.evidenceLimits).toEqual(EVIDENCE_LIMITS);
    expect(fixture.accountTypesForKind).toEqual(ACCOUNT_TYPES_FOR_KIND);
    expect(fixture.maxEvidenceBytes).toBe(MAX_EVIDENCE_BYTES);
  });
});
