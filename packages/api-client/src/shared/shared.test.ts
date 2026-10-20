import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  computeRenewalClock,
  formatCents,
  formatPhoneInternational,
  formatPhoneLocal,
  isValidEthiopianMobile,
  normalizeEthiopianPhone,
  parseMoneyCents,
  resolveListingMediaUrlWith,
  resolveMediaUrlWith,
  validateVideoFile,
  whatsappUrl,
} from './index';

describe('phone: parity with core-sdk and SQL _normalize_phone', () => {
  const fixture = JSON.parse(
    readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/msisdn.json'), 'utf8'),
  ) as { cases: Array<{ input: string | null; expected: string | null }> };

  it.each(fixture.cases)('$input → $expected', ({ input, expected }) => {
    expect(normalizeEthiopianPhone(input)).toBe(expected);
  });

  it('validates mobiles in every accepted form and formats them', () => {
    for (const ok of ['0911639555', '911639555', '+251 911 639 555', '0711639555']) {
      expect(isValidEthiopianMobile(ok)).toBe(true);
    }
    expect(isValidEthiopianMobile('0111234567')).toBe(false); // landline
    expect(isValidEthiopianMobile('12345')).toBe(false);
    expect(formatPhoneInternational('0911639555')).toBe('+251 91 163 9555');
    expect(formatPhoneLocal('+251911639555')).toBe('0911 639 555');
    expect(formatPhoneLocal(null)).toBe('—');
    expect(whatsappUrl('0911639555')).toBe('https://wa.me/251911639555');
    expect(whatsappUrl('nope')).toBeUndefined();
  });
});

describe('media url', () => {
  it('joins keys to the base, passes URLs through, and is loud without a base', () => {
    expect(resolveMediaUrlWith('https://cdn.x/', '/listings/a.webp')).toBe('https://cdn.x/listings/a.webp');
    expect(resolveMediaUrlWith('https://cdn.x', 'https://other/y.jpg')).toBe('https://other/y.jpg');
    expect(resolveMediaUrlWith(undefined, 'listings/a.webp')).toBe('listings/a.webp');
    expect(resolveMediaUrlWith('https://cdn.x', null)).toBeNull();
    expect(resolveListingMediaUrlWith('https://cdn.x', { storage_url: 's', watermarked_url: 'w' })).toBe('https://cdn.x/w');
  });
});

describe('renewal clock', () => {
  const now = Date.parse('2026-10-20T00:00:00Z');
  const ago = (d: number) => new Date(now - d * 86_400_000).toISOString();

  it('runs only for active listings, warns from day 25, is overdue from day 30', () => {
    expect(computeRenewalClock({ status: 'draft', createdAt: ago(40) }, now).phase).toBe('not_running');
    expect(computeRenewalClock({ status: 'active', createdAt: ago(10) }, now)).toMatchObject({ phase: 'ok', daysLeft: 20 });
    expect(computeRenewalClock({ status: 'active', createdAt: ago(26) }, now)).toMatchObject({ phase: 'due', daysLeft: 4, needsRenewal: true });
    expect(computeRenewalClock({ status: 'active', createdAt: ago(35) }, now)).toMatchObject({ phase: 'overdue', daysLeft: 25, level: 'danger' });
    expect(computeRenewalClock({ status: 'active', createdAt: ago(1), isDemoted: true }, now).phase).toBe('overdue');
    expect(computeRenewalClock({ status: 'active', createdAt: ago(50), lastRenewedAt: ago(2) }, now).phase).toBe('ok');
    expect(computeRenewalClock({ status: 'active', createdAt: 'not a date' }, now)).toMatchObject({ phase: 'ok', daysLeft: 30 });
  });
});

describe('money and video', () => {
  it('keeps cents and rejects malformed amounts', () => {
    expect(formatCents(parseMoneyCents('1250000.50')!)).toBe('1,250,000.50');
    expect(parseMoneyCents('1.2.3')).toBeNull();
  });

  it('sniffs the container and enforces the size cap', () => {
    const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0]);
    expect(validateVideoFile(mp4, 1000)).toEqual({ ok: true, container: 'mp4' });
    expect(validateVideoFile(mp4, 60 * 1024 * 1024)).toEqual({ ok: false, error: 'file_too_large' });
    expect(validateVideoFile(new Uint8Array(12), 1000)).toEqual({ ok: false, error: 'unsupported_format' });
  });
});
