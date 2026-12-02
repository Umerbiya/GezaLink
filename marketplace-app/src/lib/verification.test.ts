import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from '@jest/globals';

import {
  ACCOUNT_TYPES_FOR_KIND,
  canSubmitKind,
  DOCUMENT_TYPES,
  EVIDENCE_LIMITS,
  MAX_EVIDENCE_BYTES,
  parseDay,
  toSubmission,
  validateVerification,
  type VerificationForm,
} from '@/lib/verification';

describe('verification rules: parity with the server (core-sdk __fixtures__/verification-rules.json)', () => {
  const fixture = JSON.parse(
    readFileSync(join(__dirname, '../../../packages/core-sdk/src/__fixtures__/verification-rules.json'), 'utf8'),
  ) as { documentTypes: unknown; evidenceLimits: unknown; accountTypesForKind: unknown; maxEvidenceBytes: number };

  it('offers exactly the documents, photo counts and account types the service accepts', () => {
    expect(DOCUMENT_TYPES).toEqual(fixture.documentTypes);
    expect(EVIDENCE_LIMITS).toEqual(fixture.evidenceLimits);
    expect(ACCOUNT_TYPES_FOR_KIND).toEqual(fixture.accountTypesForKind);
    expect(MAX_EVIDENCE_BYTES).toBe(fixture.maxEvidenceBytes);
  });
});

const today = new Date('2026-12-02T10:00:00Z');
const id = (over: Partial<VerificationForm> = {}): VerificationForm => ({
  kind: 'identity', document_type: 'national_id', document_no: 'ET1234567', name: 'Abebe Kebede', tin: '', expires_on: '', evidenceCount: 2, ...over,
});
const licence = (over: Partial<VerificationForm> = {}): VerificationForm => ({
  kind: 'business_license', document_type: 'trade_license', document_no: 'AA/1234/2019', name: 'Abebe Real Estate PLC', tin: '0012345678',
  expires_on: '2027-06-30', evidenceCount: 1, ...over,
});

describe('validateVerification', () => {
  it('accepts a complete ID and a complete licence', () => {
    expect(validateVerification(id(), today)).toEqual({});
    expect(validateVerification(licence(), today)).toEqual({});
  });

  it('asks for a document of the right kind', () => {
    expect(validateVerification(id({ document_type: '' }), today).document_type).toBe('required');
    expect(validateVerification(id({ document_type: 'trade_license' }), today).document_type).toBe('required');
    expect(validateVerification(licence({ document_type: 'passport' }), today).document_type).toBe('required');
  });

  it('holds the number and the name to the service limits', () => {
    expect(validateVerification(id({ document_no: '  ' }), today).document_no).toBe('required');
    expect(validateVerification(id({ document_no: 'ab' }), today).document_no).toBe('documentNoShort');
    expect(validateVerification(id({ document_no: 'x'.repeat(41) }), today).document_no).toBe('documentNoLong');
    expect(validateVerification(id({ name: 'A' }), today).name).toBe('nameShort');
    expect(validateVerification(id({ name: 'x'.repeat(121) }), today).name).toBe('nameLong');
    expect(validateVerification(id({ name: '' }), today).name).toBe('required');
  });

  it('allows a TIN of letters, numbers and dashes only', () => {
    expect(validateVerification(licence({ tin: '001-234-5678' }), today).tin).toBeUndefined();
    expect(validateVerification(licence({ tin: '001 234' }), today).tin).toBe('tin');
    expect(validateVerification(licence({ tin: 'x'.repeat(31) }), today).tin).toBe('tin');
  });

  it('needs the renewal date of a licence and takes an optional, future date on an ID', () => {
    expect(validateVerification(licence({ expires_on: '' }), today).expires_on).toBe('required');
    expect(validateVerification(id({ expires_on: '' }), today).expires_on).toBeUndefined();
    expect(validateVerification(id({ expires_on: '2030-02-30' }), today).expires_on).toBe('date');
    expect(validateVerification(id({ expires_on: '15/01/2030' }), today).expires_on).toBe('date');
    expect(validateVerification(id({ expires_on: '2026-12-01' }), today).expires_on).toBe('datePast');
    expect(validateVerification(id({ expires_on: '2026-12-02' }), today).expires_on).toBeUndefined();
  });

  it('counts photos per kind', () => {
    expect(validateVerification(id({ evidenceCount: 0 }), today).evidence).toBe('photosFew');
    expect(validateVerification(id({ evidenceCount: 3 }), today).evidence).toBeUndefined();
    expect(validateVerification(id({ evidenceCount: 4 }), today).evidence).toBe('photosFew');
    expect(validateVerification(licence({ evidenceCount: 3 }), today).evidence).toBe('photosFew');
  });
});

describe('helpers', () => {
  it('parses only real calendar days', () => {
    expect(parseDay('2027-02-28')?.toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(parseDay('2027-02-29')).toBeNull();
    expect(parseDay('2027-2-1')).toBeNull();
  });

  it('knows which account may submit which kind', () => {
    expect(canSubmitKind('identity', 'individual')).toBe(true);
    expect(canSubmitKind('identity', 'none')).toBe(true);
    expect(canSubmitKind('identity', 'agency')).toBe(false);
    expect(canSubmitKind('business_license', 'agency')).toBe(true);
    expect(canSubmitKind('business_license', 'individual')).toBe(false);
    expect(canSubmitKind('business_license', null)).toBe(true);
  });

  it('builds the submission with blanks as nulls', () => {
    expect(toSubmission(id({ document_no: ' ET1 ', name: ' Abebe ' }), ['verifications/p/a.jpg'])).toEqual({
      kind: 'identity', document_type: 'national_id', document_no: 'ET1', name_on_document: 'Abebe', tin: null, expires_on: null,
      evidence_keys: ['verifications/p/a.jpg'],
    });
  });
});
