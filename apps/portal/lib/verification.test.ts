import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  ACCOUNT_TYPES_FOR_KIND, DOCUMENT_TYPES, EVIDENCE_LIMITS, MAX_EVIDENCE_BYTES, canSubmit, validateVerification, type VerificationForm,
} from './verification';

const fixture = JSON.parse(
  readFileSync(new URL('../../../packages/core-sdk/src/__fixtures__/verification-rules.json', import.meta.url), 'utf8'),
);

const form = (over: Partial<VerificationForm> = {}): VerificationForm => ({
  kind: 'identity', document_type: 'national_id', document_no: 'ET-123456', name: 'Abebe Kebede', tin: '', expires_on: '', evidenceCount: 1, ...over,
});
const today = new Date('2026-12-24T10:00:00Z');

describe('the portal\'s verification rules', () => {
  it('match the fixture the service is pinned to', () => {
    expect(DOCUMENT_TYPES).toEqual(fixture.documentTypes);
    expect(EVIDENCE_LIMITS).toEqual(fixture.evidenceLimits);
    expect(ACCOUNT_TYPES_FOR_KIND).toEqual(fixture.accountTypesForKind);
    expect(MAX_EVIDENCE_BYTES).toBe(fixture.maxEvidenceBytes);
  });

  it('accept a complete ID and name every problem of an empty licence', () => {
    expect(validateVerification(form(), today)).toEqual({});
    expect(validateVerification(form({ kind: 'business_license', document_type: '', document_no: '', name: '', evidenceCount: 0 }), today))
      .toEqual({ document_type: 'required', document_no: 'required', name: 'required', expires_on: 'required', evidence: 'photosFew' });
  });

  it('refuse a past date, a bad TIN and too many photos', () => {
    expect(validateVerification(form({ expires_on: '2026-12-23', tin: '1 2', evidenceCount: 4 }), today))
      .toEqual({ expires_on: 'datePast', tin: 'tin', evidence: 'photosFew' });
  });

  it('offer a submission only for the right account, with a verified contact, when nothing is waiting or approved', () => {
    const base = { accountType: 'individual', contactVerified: true, status: 'none' };
    expect(canSubmit('identity', base)).toBe(true);
    expect(canSubmit('identity', { ...base, accountType: null })).toBe(true);
    expect(canSubmit('identity', { ...base, status: 'rejected' })).toBe(true);
    expect(canSubmit('identity', { ...base, status: 'submitted' })).toBe(false);
    expect(canSubmit('identity', { ...base, status: 'approved' })).toBe(false);
    expect(canSubmit('identity', { ...base, contactVerified: false })).toBe(false);
    expect(canSubmit('business_license', base)).toBe(false);
  });
});
