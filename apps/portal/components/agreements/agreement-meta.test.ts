import { describe, expect, it } from 'vitest';
import { fieldsLocked, stepFor } from '@Gezalink/api/domain/agreement-steps';
import {
  CAPTURE_STEPS,
  cleanAmount,
  EMPTY_DRAFT,
  isFilled,
  newClientDraftId,
  normalizeSerial,
  photoProblem,
  stepProgress,
  validateDraft,
} from './agreement-meta';

const FULL = {
  ...EMPTY_DRAFT,
  ownerName: 'Abebe',
  ownerPhone: '0911000000',
  tenantName: 'Sara',
  tenantPhone: '+251922000000',
  agreedAmount: '25,000',
};

describe('isFilled — mirrors save_agreement_draft', () => {
  it('needs all five fields', () => {
    expect(isFilled(FULL)).toBe(true);
    for (const k of ['ownerName', 'ownerPhone', 'tenantName', 'tenantPhone', 'agreedAmount'] as const) {
      expect(isFilled({ ...FULL, [k]: '  ' })).toBe(false);
    }
  });
  it('does not need the lease period or terms', () => {
    expect(isFilled({ ...FULL, leasePeriodMonths: '', otherTerms: '' })).toBe(true);
  });
});

describe('validateDraft', () => {
  it('allows a partial draft', () => {
    expect(validateDraft(EMPTY_DRAFT)).toEqual({});
  });
  it('accepts a complete, well-formed one', () => {
    expect(validateDraft({ ...FULL, leasePeriodMonths: '12' })).toEqual({});
  });
  it('flags a bad phone, amount and lease period', () => {
    const e = validateDraft({ ...FULL, ownerPhone: 'abc', agreedAmount: '-3', leasePeriodMonths: '1.5' });
    expect(Object.keys(e).sort()).toEqual(['agreedAmount', 'leasePeriodMonths', 'ownerPhone']);
  });
});

describe('cleanAmount', () => {
  it('strips thousands separators and returns null for blank', () => {
    expect(cleanAmount('25,000.50')).toBe('25000.50');
    expect(cleanAmount('  ')).toBeNull();
  });
});

describe('normalizeSerial', () => {
  it('trims and upper-cases, because the server matches exactly', () => {
    expect(normalizeSerial('  gz-2026-000123 ')).toBe('GZ-2026-000123');
  });
});

describe('photoProblem', () => {
  it('requires a jpeg/png under 8 MB', () => {
    expect(photoProblem(null)).toBeTruthy();
    expect(photoProblem({ type: 'image/webp', size: 10 })).toBeTruthy();
    expect(photoProblem({ type: 'image/jpeg', size: 9 * 1024 * 1024 })).toBeTruthy();
    expect(photoProblem({ type: 'image/png', size: 1024 })).toBeNull();
  });
});

describe('the step machine', () => {
  it('walks draft → filled → tenant_signed → owner_signed → photo_uploaded in order', () => {
    expect(stepFor(null)).toBe('fill');
    expect(stepFor('draft')).toBe('fill');
    expect(stepFor('filled')).toBe('tenant_sign');
    expect(stepFor('tenant_signed')).toBe('owner_sign');
    expect(stepFor('owner_signed')).toBe('photo');
    expect(stepFor('photo_uploaded')).toBe('done');
    expect(stepFor('verified')).toBe('done');
  });
  it('locks the details from the tenant signature on', () => {
    expect(fieldsLocked(null)).toBe(false);
    expect(fieldsLocked('draft')).toBe(false);
    expect(fieldsLocked('filled')).toBe(false);
    for (const s of ['tenant_signed', 'owner_signed', 'photo_uploaded', 'verified'] as const) {
      expect(fieldsLocked(s)).toBe(true);
    }
  });
  it('reports stepper progress in the same order', () => {
    const order = [null, 'draft', 'filled', 'tenant_signed', 'owner_signed', 'photo_uploaded'] as const;
    const progress = order.map(stepProgress);
    expect(progress).toEqual([0, 0, 1, 2, 3, 4]);
    expect(CAPTURE_STEPS).toHaveLength(4);
  });
});

describe('newClientDraftId', () => {
  it('returns a v4 uuid, with or without crypto.randomUUID', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(newClientDraftId()).toMatch(uuid);
    const real = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      expect(newClientDraftId()).toMatch(uuid);
    } finally {
      Object.defineProperty(globalThis.crypto, 'randomUUID', { value: real, configurable: true });
    }
  });
});
