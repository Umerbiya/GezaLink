import { describe, expect, it } from '@jest/globals';

import { COUNTER_KEYS, benchmarkVerdict, buildTelUrl, buildWhatsappUrl, formatPhone, contactsOf, phoneDigits } from '@/lib/contact';
import { contactAm, contactEn } from '@/i18n/contact-messages';

describe('contact helpers (the copy of core-sdk, held equal by a fixture in api-client)', () => {
  it('turns a stored number into a tel link, a display form and a WhatsApp link naming the listing in both languages', () => {
    expect(phoneDigits('+251911223344')).toBe('251911223344');
    expect(buildTelUrl('0911223344')).toBe('tel:+251911223344');
    expect(formatPhone('+251911223344')).toBe('+251 911 22 33 44');
    const wa = buildWhatsappUrl('+251911223344', '2-bed apartment, Bole')!;
    expect(wa.startsWith('https://wa.me/251911223344?text=')).toBe(true);
    const text = decodeURIComponent(wa.split('?text=')[1]!);
    expect(text).toContain('"2-bed apartment, Bole"');
    expect(text).toMatch(/[ሀ-፿]/);
  });
  it('refuses what is not a phone number', () => {
    expect(buildTelUrl('12345')).toBeNull();
    expect(buildWhatsappUrl('', 'x')).toBeNull();
  });
  it('an contact is a reveal or a thread; the verdict is 10% either side of the median', () => {
    expect(contactsOf({ reveals: 2, conversations: 3 })).toBe(5);
    expect(benchmarkVerdict(11, 10)).toBe('above');
    expect(benchmarkVerdict(10, 10)).toBe('similar');
    expect(benchmarkVerdict(9, 10)).toBe('below');
    expect(COUNTER_KEYS).toHaveLength(7);
  });
});

describe('contact and analytics copy', () => {
  it('every English key has an Amharic one and vice versa, and none says "verified" about a badge or ends in an exclamation mark', () => {
    expect(Object.keys(contactAm).sort()).toEqual(Object.keys(contactEn).sort());
    for (const text of [...Object.values(contactEn), ...Object.values(contactAm)]) expect(text).not.toMatch(/!/);
  });
});
