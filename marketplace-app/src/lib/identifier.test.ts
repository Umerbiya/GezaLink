import { describe, expect, it } from '@jest/globals';
import { detectIdentifier, isEmailContact, isValidEmail } from '@/lib/identifier';

describe('detectIdentifier', () => {
  it('reads an email, trimmed and lowercased', () => {
    expect(detectIdentifier('  Abebe@Example.COM ')).toEqual({ kind: 'email', email: 'abebe@example.com' });
  });
  it('reads Ethiopian phones in every spelling as E.164', () => {
    for (const raw of ['0912345678', '912345678', '251912345678', '+251912345678', '09 12 34 56 78']) {
      expect(detectIdentifier(raw)).toEqual({ kind: 'phone', phone: '+251912345678' });
    }
  });
  it('rejects a malformed email and never falls back to a phone', () => {
    expect(detectIdentifier('abebe@')).toBeNull();
    expect(detectIdentifier('a b@example.com')).toBeNull();
  });
  it('rejects empty, junk and foreign numbers', () => {
    expect(detectIdentifier('')).toBeNull();
    expect(detectIdentifier('   ')).toBeNull();
    expect(detectIdentifier('hello')).toBeNull();
    expect(detectIdentifier('+14155550123')).toBeNull();
  });
});

describe('isValidEmail / isEmailContact', () => {
  it('validates the shape', () => {
    expect(isValidEmail('a@b.co')).toBe(true);
    expect(isValidEmail('a@b')).toBe(false);
  });
  it('tells an email contact from a phone one', () => {
    expect(isEmailContact('a@b.co')).toBe(true);
    expect(isEmailContact('+251912345678')).toBe(false);
  });
});
