import { describe, expect, it } from '@jest/globals';
import { isValidEthiopianPhone, toE164Ethiopia } from '@/lib/phone';

describe('isValidEthiopianPhone', () => {
  it('accepts common Ethiopian formats', () => {
    expect(isValidEthiopianPhone('0912345678')).toBe(true);
    expect(isValidEthiopianPhone('912345678')).toBe(true);
    expect(isValidEthiopianPhone('+251912345678')).toBe(true);
    expect(isValidEthiopianPhone('251912345678')).toBe(true);
    expect(isValidEthiopianPhone('09 12 34 56 78')).toBe(true);
    expect(isValidEthiopianPhone('0712345678')).toBe(true); // Safaricom Ethiopia line
    expect(isValidEthiopianPhone('+251712345678')).toBe(true);
  });
  it('rejects invalid numbers', () => {
    expect(isValidEthiopianPhone('12345')).toBe(false);
    expect(isValidEthiopianPhone('0812345678')).toBe(false); // must be a 9/7 line
    expect(isValidEthiopianPhone('+15551234567')).toBe(false); // non-Ethiopian
    expect(isValidEthiopianPhone('')).toBe(false);
  });
});

describe('toE164Ethiopia', () => {
  it('normalizes every accepted form to +2519XXXXXXXX', () => {
    expect(toE164Ethiopia('0912345678')).toBe('+251912345678');
    expect(toE164Ethiopia('912345678')).toBe('+251912345678');
    expect(toE164Ethiopia('251912345678')).toBe('+251912345678');
    expect(toE164Ethiopia('+251912345678')).toBe('+251912345678');
    expect(toE164Ethiopia('09 12 34 56 78')).toBe('+251912345678');
  });
});
