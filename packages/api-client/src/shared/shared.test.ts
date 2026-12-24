import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  computeRenewalClock,
  formatCents,
  formatPhoneInternational,
  formatPhoneLocal,
  inboxUx,
  isValidEthiopianMobile,
  listingWizard as w,
  messageSafety,
  normalizeEthiopianPhone,
  offers,
  viewings,
  contact,
  parseMoneyCents,
  premiumStrip,
  savedSearchAlerts,
  searchQuery,
  resolveListingMediaUrlWith,
  resolveMediaUrlWith,
  sha256Hex,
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

describe('sha256Hex (a payment receipt is hashed on the device, S4.4)', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ])('matches the published vector for %j', (text, hex) => {
    expect(sha256Hex(new TextEncoder().encode(text))).toBe(hex);
  });

  it('matches Node on every length around the 55/56/63/64-byte padding boundaries and on a few large files', () => {
    for (const n of [...Array.from({ length: 140 }, (_, i) => i), 1000, 65_535, 65_536, 1_000_003]) {
      const bytes = new Uint8Array(randomBytes(n));
      expect(sha256Hex(bytes), `length ${n}`).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });
});

describe('premium strip: parity with core-sdk (packages/core-sdk/src/ranking)', () => {
  const fixture = JSON.parse(
    readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/premium-strip.json'), 'utf8'),
  ) as {
    fnv: { input: string; hash: number }[];
    mix: { input: number; mixed: number }[];
    keys: { filters: Record<string, unknown>; same_as: Record<string, unknown> }[];
    rotations: { name: string; key: string; slots: number; candidates: string[]; hours: number[]; expected: string[][] }[];
  };

  it('hashes like the fixture', () => {
    for (const f of fixture.fnv) expect(premiumStrip.fnv1a32(f.input), f.input).toBe(f.hash);
  });

  it('mixes like the fixture', () => {
    for (const m of fixture.mix) expect(premiumStrip.mix32(m.input), String(m.input)).toBe(m.mixed);
  });

  it('keys equal filter sets alike', () => {
    for (const k of fixture.keys) expect(premiumStrip.searchKey(k.filters)).toBe(premiumStrip.searchKey(k.same_as));
  });

  it('rotates exactly as the server does', () => {
    for (const r of fixture.rotations) {
      const cands = r.candidates.map((id) => ({ id }));
      const got = r.hours.map((h) => premiumStrip.rotate(cands, { key: r.key, hour: h, slots: r.slots }).map((c) => c.id));
      expect(got, r.name).toEqual(r.expected);
    }
  });

  it('splits a result list without losing or repeating a listing', () => {
    const results = Array.from({ length: 9 }, (_, i) => ({ id: `r${i}`, premium: i % 2 === 0 }));
    const { strip, organic } = premiumStrip.splitPremiumStrip(results, (r) => r.premium, { key: 'k', hour: 7, slots: 3 });
    expect(strip).toHaveLength(3);
    expect(strip.every((s) => s.premium)).toBe(true);
    expect([...strip, ...organic].map((r) => r.id).sort()).toEqual(results.map((r) => r.id).sort());
  });
});

describe('message safety hint: parity with core-sdk', () => {
  const fixture = JSON.parse(
    readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/message-safety.json'), 'utf8'),
  ) as { cases: Array<{ input: string; expected: 'phone' | 'payment' | null }> };

  it.each(fixture.cases)('$input → $expected', ({ input, expected }) => {
    expect(messageSafety.detectSafetyHint(input)).toBe(expected);
  });
});

describe('offer rules: parity with core-sdk', () => {
  const fixture = JSON.parse(readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/offers.json'), 'utf8')) as {
    band: Array<{ price: number; min: number; max: number }>;
    inBand: Array<{ price: number; amount: number; ok: boolean }>;
    draft: Array<{ name: string; draft: Parameters<typeof offers.validateOfferDraft>[0]; error: string | null }>;
  };

  it.each(fixture.band)('band of $price', ({ price, min, max }) => {
    expect(offers.offerAmountBand(price)).toEqual({ min, max });
  });
  it.each(fixture.inBand)('$amount on $price → $ok', ({ price, amount, ok }) => {
    expect(offers.isOfferAmountInBand(price, amount)).toBe(ok);
  });
  it.each(fixture.draft.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(offers.validateOfferDraft(c.draft)).toBe(c.error);
  });
});

describe('viewing rules: parity with core-sdk', () => {
  const fixture = JSON.parse(readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/viewings.json'), 'utf8')) as {
    now: string;
    slots: Array<{ name: string; slots: Parameters<typeof viewings.validateViewingSlots>[0]; error: string | null }>;
    ics: { input: Parameters<typeof viewings.buildViewingIcs>[0] & { now: string }; expected: string };
  };

  it.each(fixture.slots.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(viewings.validateViewingSlots(c.slots, new Date(fixture.now))).toBe(c.error);
  });
  it('writes the same calendar file', () => {
    const input = fixture.ics.input;
    expect(viewings.buildViewingIcs({ ...input, now: new Date(input.now) })).toBe(fixture.ics.expected);
  });
});

describe('contact helpers, held equal to core-sdk by the fixture (S5.4)', () => {
  const fixture = JSON.parse(readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/contact.json'), 'utf8')) as {
    phones: Array<{ input: string; digits: string | null; tel: string | null; formatted: string }>;
    whatsapp: Array<{ phone: string; title: string; url: string | null; reference?: string; message: string; link: string | null }>;
    verdicts: Array<{ mine: number; median: number; verdict: string }>;
    telegram: Array<{ input: string; username: string | null; url: string | null }>;
  };
  it('phones: digits, tel link and display', () => {
    for (const c of fixture.phones) {
      expect(contact.phoneDigits(c.input), c.input).toBe(c.digits);
      expect(contact.buildTelUrl(c.input), c.input).toBe(c.tel);
      expect(contact.formatPhone(c.input), c.input).toBe(c.formatted);
    }
  });
  it('whatsapp: the bilingual prefill and the link', () => {
    for (const c of fixture.whatsapp) {
      expect(contact.buildWhatsappMessage(c.title, c.url, c.reference)).toBe(c.message);
      expect(contact.buildWhatsappUrl(c.phone, c.title, c.url, c.reference)).toBe(c.link);
    }
  });
  it('telegram: the username and the t.me link', () => {
    for (const c of fixture.telegram) {
      expect(contact.normalizeTelegramUsername(c.input), c.input).toBe(c.username);
      expect(contact.buildTelegramUrl(c.input), c.input).toBe(c.url);
    }
  });
  it('benchmark verdicts', () => {
    for (const c of fixture.verdicts) expect(contact.benchmarkVerdict(c.mine, c.median)).toBe(c.verdict);
  });
});

describe('inbox UX rules: parity with core-sdk', () => {
  const fixture = JSON.parse(readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/inbox-ux.json'), 'utf8')) as {
    now: string;
    dayKey: Array<{ at: string; key: string }>;
    dayLabel: Array<{ key: string; kind: string }>;
    separators: { messages: Array<{ id: string; created_at: string }>; rows: string[] };
    unread: Array<{ count: number; text: string | null }>;
    quickReplies: Array<{ name: string; custom: unknown[] | null; locale: 'en' | 'am'; expected: string[] }>;
    transient: Array<{ code: string | null; transient: boolean }>;
    retry: Array<{ attempt: number; ms: number }>;
    delivery: Array<{ seq: number; readSeq: number; state: string }>;
  };

  it.each(fixture.dayKey)('day of $at is $key', ({ at, key }) => expect(inboxUx.dayKey(at)).toBe(key));
  it.each(fixture.dayLabel)('$key reads as $kind', ({ key, kind }) => expect(inboxUx.dayLabelKind(key, fixture.now)).toBe(kind));
  it('separates the days', () => {
    const rows = inboxUx.withDaySeparators(fixture.separators.messages, fixture.now).map((r) => (r.type === 'day' ? `day:${r.key}:${r.kind}` : r.message.id));
    expect(rows).toEqual(fixture.separators.rows);
  });
  it.each(fixture.unread)('unread $count shows $text', ({ count, text }) => expect(inboxUx.unreadBadgeText(count)).toBe(text));
  it.each(fixture.quickReplies.map((c) => [c.name, c] as const))('quick replies: %s', (_n, c) => {
    expect(inboxUx.resolveQuickReplies(c.custom, c.locale)).toEqual(c.expected);
  });
  it.each(fixture.transient)('send error $code is transient: $transient', ({ code, transient }) => expect(inboxUx.isTransientSendError(code)).toBe(transient));
  it.each(fixture.retry)('retry $attempt waits $ms ms', ({ attempt, ms }) => expect(inboxUx.retryDelayMs(attempt)).toBe(ms));
  it.each(fixture.delivery)('seq $seq, read $readSeq is $state', ({ seq, readSeq, state }) => expect(inboxUx.deliveryOf(seq, readSeq)).toBe(state));
});

describe('saved-search alert frequency: parity with core-sdk (S6.4)', () => {
  const fixture = JSON.parse(readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/saved-search-alerts.json'), 'utf8')) as {
    reads: Array<{ name: string; filters: unknown; frequency: string }>;
    writes: Array<{ name: string; filters: object; frequency: Parameters<typeof savedSearchAlerts.withAlertFrequency>[1]; expected: unknown }>;
  };

  it.each(fixture.reads.map((c) => [c.name, c] as const))('reads %s', (_name, c) => {
    expect(savedSearchAlerts.alertFrequencyOf(c.filters)).toBe(c.frequency);
  });
  it.each(fixture.writes.map((c) => [c.name, c] as const))('writes %s', (_name, c) => {
    expect(savedSearchAlerts.withAlertFrequency(c.filters, c.frequency)).toEqual(c.expected);
  });
});

describe('smart search rules: parity with core-sdk (packages/core-sdk/src/search)', () => {
  const fixture = JSON.parse(readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__/search-query.json'), 'utf8')) as {
    normalize: { input: string; output: string }[];
    interpret: { input: string; patch: Record<string, unknown>; remainder: string }[];
    codec: { input: string; query: Record<string, unknown>; params: Record<string, string> }[];
    saved: { input: unknown; query: Record<string, unknown> }[];
    highlight: { label: string; query: string; ranges: [number, number][] }[];
  };
  it.each(fixture.normalize)('normalizes $input', ({ input, output }) => expect(searchQuery.normalizeSearchText(input)).toBe(output));
  it.each(fixture.interpret)('reads "$input"', ({ input, patch, remainder }) => {
    const r = searchQuery.interpretSearchText(input);
    expect(r.patch).toEqual(patch);
    expect(r.remainder).toBe(remainder);
  });
  it.each(fixture.codec)('parses $input', ({ input, query, params }) => {
    const q = searchQuery.parseSearchQuery(new URLSearchParams(input));
    expect(q).toEqual(query);
    expect(searchQuery.searchQueryToParams(q)).toEqual(params);
  });
  it.each(fixture.saved)('reads a stored filter set', ({ input, query }) => expect(searchQuery.savedFiltersToQuery(input)).toEqual(query));
  it.each(fixture.highlight)('highlights $query in $label', ({ label, query, ranges }) =>
    expect(searchQuery.highlightRanges(label, query)).toEqual(ranges));

  it('is the concatenation of the four core-sdk files (regenerate it, never edit it)', () => {
    const dir = join(__dirname, '../../../core-sdk/src/search/');
    const copy = readFileSync(join(__dirname, 'search-query.ts'), 'utf8');
    for (const f of ['query', 'normalize', 'parse', 'codec']) {
      const body = readFileSync(join(dir, `${f}.ts`), 'utf8').replace(/^import[^;]*?from '\.\/[a-z]+';\n/gms, '').trim();
      expect(copy.includes(body), `${f}.ts differs from its copy`).toBe(true);
    }
  });
});
