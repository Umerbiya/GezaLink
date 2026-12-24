import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  benchmarkVerdict,
  buildTelUrl,
  buildWhatsappUrl,
  buildWhatsappMessage,
  buildTelegramUrl,
  normalizeTelegramUsername,
  formatPhone,
  contactsOf,
  percentOf,
  phoneDigits,
  trendMax,
} from './index';

const fixture = JSON.parse(readFileSync(join(__dirname, '../__fixtures__/contact.json'), 'utf8')) as {
  phones: Array<{ input: string; digits: string | null; tel: string | null; formatted: string }>;
  whatsapp: Array<{ phone: string; title: string; url: string | null; reference?: string; message: string; link: string | null }>;
  verdicts: Array<{ mine: number; median: number; verdict: string }>;
  telegram: Array<{ input: string; username: string | null; url: string | null }>;
};

describe('contact links (spec engagement §4)', () => {
  it.each(fixture.phones.map((c) => [JSON.stringify(c.input), c] as const))('phone %s', (_n, c) => {
    expect(phoneDigits(c.input)).toBe(c.digits);
    expect(buildTelUrl(c.input)).toBe(c.tel);
    expect(formatPhone(c.input)).toBe(c.formatted);
  });
  it.each(fixture.whatsapp.map((c, i) => [`case ${i}`, c] as const))('whatsapp %s', (_n, c) => {
    expect(buildWhatsappMessage(c.title, c.url, c.reference)).toBe(c.message);
    expect(buildWhatsappUrl(c.phone, c.title, c.url, c.reference)).toBe(c.link);
  });
  it('the prefill carries the listing in both languages', () => {
    const m = buildWhatsappMessage('Bole flat');
    expect(m).toContain('Hello, I am interested in your listing "Bole flat"');
    expect(m).toMatch(/[ሀ-፿]/);
    expect(m.match(/"Bole flat"/g)).toHaveLength(2);
  });
});

describe('telegram links', () => {
  it.each(fixture.telegram.map((c) => [JSON.stringify(c.input), c] as const))('username %s', (_n, c) => {
    expect(normalizeTelegramUsername(c.input)).toBe(c.username);
    expect(buildTelegramUrl(c.input)).toBe(c.url);
  });
});

describe('analytics helpers (spec engagement §6)', () => {
  it.each(fixture.verdicts.map((c) => [`${c.mine} vs ${c.median}`, c] as const))('benchmark %s', (_n, c) => {
    expect(benchmarkVerdict(c.mine, c.median)).toBe(c.verdict);
  });
  it('an contact is a reveal or a thread', () => expect(contactsOf({ reveals: 3, conversations: 2 })).toBe(5));
  it('percentOf rounds and refuses to divide by nothing', () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(1, 0)).toBeNull();
  });
  it('trendMax scales a series', () => expect(trendMax([{ views: 2 }, { views: 9 }, {}], 'views')).toBe(9));
});
