import { describe, it, expect } from 'vitest';
import {
  detectIdentifier,
  normalizePhone,
  isValidEmail,
  validatePassword,
  friendlyAuthError,
  MIN_PASSWORD_LENGTH,
} from '../public/auth-core';

describe('normalizePhone', () => {
  it('coerces Ethiopian local formats to E.164', () => {
    expect(normalizePhone('0912345678')).toBe('+251912345678');
    expect(normalizePhone('912345678')).toBe('+251912345678');
    expect(normalizePhone('251912345678')).toBe('+251912345678');
    expect(normalizePhone('+251912345678')).toBe('+251912345678');
  });

  it('strips spaces, dashes and parens', () => {
    expect(normalizePhone('091 234 5678')).toBe('+251912345678');
    expect(normalizePhone('+251-91-234-5678')).toBe('+251912345678');
  });

  it('handles the 00 international prefix', () => {
    expect(normalizePhone('00251912345678')).toBe('+251912345678');
  });

  it('rejects clearly invalid input', () => {
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('+12')).toBeNull();
  });
});

describe('isValidEmail', () => {
  it('accepts well-formed addresses and rejects junk', () => {
    expect(isValidEmail('a@b.com')).toBe(true);
    expect(isValidEmail('user.name@sub.domain.et')).toBe(true);
    expect(isValidEmail('no-at')).toBe(false);
    expect(isValidEmail('a@b')).toBe(false);
    expect(isValidEmail('a b@c.com')).toBe(false);
  });
});

describe('detectIdentifier', () => {
  it('classifies emails (lower-cased)', () => {
    expect(detectIdentifier('User@Example.com')).toEqual({ kind: 'email', email: 'user@example.com' });
  });

  it('classifies phones (normalised)', () => {
    expect(detectIdentifier('0912345678')).toEqual({ kind: 'phone', phone: '+251912345678' });
  });

  it('returns null for unusable input', () => {
    expect(detectIdentifier('')).toBeNull();
    expect(detectIdentifier('not-an-email@')).toBeNull();
  });
});

describe('validatePassword', () => {
  it('enforces the minimum length', () => {
    expect(validatePassword('a'.repeat(MIN_PASSWORD_LENGTH))).toBeNull();
    expect(validatePassword('short')).toContain(`${MIN_PASSWORD_LENGTH}`);
  });
});

describe('friendlyAuthError', () => {
  it('never leaks which field was wrong for bad credentials', () => {
    expect(friendlyAuthError('Invalid login credentials')).toMatch(/incorrect/i);
  });

  it('maps expired/invalid OTP', () => {
    expect(friendlyAuthError('Token has expired or is invalid')).toMatch(/invalid or has expired/i);
  });

  it('maps rate-limit copy', () => {
    expect(friendlyAuthError('over_request_rate_limit')).toMatch(/too many/i);
  });

  it('stays anti-enumeration for not-found', () => {
    expect(friendlyAuthError('User not found')).toMatch(/if that account exists/i);
  });

  it('falls back generically for unknown/empty', () => {
    expect(friendlyAuthError('')).toMatch(/something went wrong/i);
    expect(friendlyAuthError(undefined)).toMatch(/something went wrong/i);
  });
});
