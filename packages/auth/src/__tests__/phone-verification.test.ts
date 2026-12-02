import { describe, expect, it } from 'vitest';

import { phoneTempEmail } from '../identity';
import { canonicalPhone } from '../phone-verification';

/**
 * The phone row records WHICH number passed its OTP, and "a new number means re-verify" compares those strings, so every spelling
 * of one number must become one string, and it must be the same number `phoneTempEmail` (the signup address) is built from.
 */
describe('canonicalPhone', () => {
  it('turns every Ethiopian spelling into one E.164 string', () => {
    for (const input of ['+251911223344', '251911223344', '0911223344', '+251 911 22 33 44', '251-911-223-344', '911223344']) {
      expect(canonicalPhone(input), input).toBe('+251911223344');
    }
  });

  it('agrees with the number phoneTempEmail builds its address from', () => {
    for (const input of ['+251911223344', '0911223344', '251 91 122 3344']) {
      expect(`${canonicalPhone(input).slice(1)}@phone.gezalink.invalid`).toBe(phoneTempEmail(input));
    }
  });

  it('keeps a foreign number as its own digits', () => {
    expect(canonicalPhone('+1 (415) 555-0100')).toBe('+14155550100');
  });

  it('tells two different numbers apart', () => {
    expect(canonicalPhone('0911223344')).not.toBe(canonicalPhone('0911223345'));
  });
});
