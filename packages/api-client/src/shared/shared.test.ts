import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  computeRenewalClock,
  formatCents,
  formatPhoneInternational,
  formatPhoneLocal,
  isValidEthiopianMobile,
  listingWizard as w,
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

describe('listing wizard: parity with the portal copy (apps/portal/lib/listing-wizard.ts)', () => {
  const fixture = JSON.parse(
    readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/listing-wizard.json'), 'utf8'),
  ) as {
    cases: Array<{
      name: string;
      values: Parameters<typeof w.validateStep>[1];
      errors: Record<string, unknown>;
      errorsNoPhotos: unknown;
      payloads: Record<string, unknown>;
      firstIncomplete: { photos0: string | null; photos3: string | null };
    }>;
    fromDetail: { detail: unknown; values: unknown };
    fromDetailNoMeta: { detail: unknown; values: unknown };
    photoHint: Array<{ width: number; height: number; hint: string | null }>;
    moveId: Array<{ ids: string[]; id: string; delta: -1 | 1; out: string[] }>;
    dropBefore: Array<{ ids: string[]; id: string; target: string; out: string[] }>;
    stepForField: Array<{ field: string; step: string }>;
    statuses: Array<{ status: string; autosave: boolean; editable: boolean }>;
  };

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    for (const step of w.WIZARD_STEPS) {
      expect(w.validateStep(step, c.values, { photoCount: 3 })).toEqual(c.errors[step]);
      expect(w.toPayload(c.values, step)).toEqual(c.payloads[step]);
    }
    expect(w.validateStep('photos', c.values, { photoCount: 0 })).toEqual(c.errorsNoPhotos);
    expect(w.toPayload(c.values)).toEqual(c.payloads.all);
    expect(w.firstIncompleteStep(c.values, 0)).toBe(c.firstIncomplete.photos0);
    expect(w.firstIncompleteStep(c.values, 3)).toBe(c.firstIncomplete.photos3);
  });

  it('reads a listing back into the form', () => {
    expect(w.fromDetail(fixture.fromDetail.detail as never)).toEqual(fixture.fromDetail.values);
    expect(w.fromDetail(fixture.fromDetailNoMeta.detail as never)).toEqual(fixture.fromDetailNoMeta.values);
  });

  it('hints, reorders and knows which statuses autosave', () => {
    for (const h of fixture.photoHint) expect(w.photoHint(h.width, h.height)).toBe(h.hint);
    for (const m of fixture.moveId) expect(w.moveId(m.ids, m.id, m.delta)).toEqual(m.out);
    for (const d of fixture.dropBefore) expect(w.dropBefore(d.ids, d.id, d.target)).toEqual(d.out);
    for (const f of fixture.stepForField) expect(w.stepForField(f.field)).toBe(f.step);
    for (const s of fixture.statuses) {
      expect(w.isAutosaveStatus(s.status)).toBe(s.autosave);
      expect(w.isEditableInWizard(s.status)).toBe(s.editable);
    }
  });
});
