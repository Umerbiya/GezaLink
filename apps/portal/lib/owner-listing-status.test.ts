import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  LISTING_STATUSES,
  OWNER_CHANGES_REQUESTED_KEY,
  OWNER_STATUS_KEY,
  ownerAppLink,
  ownerStatusKey,
  ownerStatusVariant,
} from './owner-listing-status';

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(__dirname, `../messages/${locale}.json`), 'utf8')).owner as Record<string, string>;

describe('owner listing status labels', () => {
  it('covers every ListingStatus in the schema, and nothing else', () => {
    const schema = readFileSync(resolve(__dirname, '../../../packages/database/prisma/schema.prisma'), 'utf8');
    const block = schema.match(/enum ListingStatus \{([\s\S]*?)\n\}/)![1]!;
    const values = block
      .split('\n')
      .map((l) => l.replace(/\/\/.*$/, '').trim())
      .filter((l) => /^[a-z_]+$/.test(l));
    expect(values.sort()).toEqual([...LISTING_STATUSES].sort());
    expect(Object.keys(OWNER_STATUS_KEY).sort()).toEqual([...LISTING_STATUSES].sort());
  });

  it.each(['en', 'am'])('every status has a translated label in %s', (locale) => {
    const m = messages(locale);
    for (const status of LISTING_STATUSES) {
      const key = ownerStatusKey(status)!;
      expect(m[key], `${locale}.owner.${key} (${status})`).toBeTruthy();
    }
    expect(m[OWNER_CHANGES_REQUESTED_KEY]).toBeTruthy();
  });

  it('shows a draft with a rejection reason as "Changes requested", a plain draft as Draft', () => {
    expect(ownerStatusKey('draft', 'Photos are blurry')).toBe(OWNER_CHANGES_REQUESTED_KEY);
    expect(ownerStatusKey('draft', '  ')).toBe('statusDraft');
    expect(ownerStatusKey('draft', null)).toBe('statusDraft');
    expect(ownerStatusVariant('draft', 'x')).toBe('destructive');
  });

  it('an unknown status has no key (the page falls back to the raw text)', () => {
    expect(ownerStatusKey('pending_review')).toBeNull();
    expect(ownerStatusKey('rejected')).toBeNull();
  });

  it('deep-links a listing into the app', () => {
    expect(ownerAppLink('abc-123')).toBe('gezalink://owner/abc-123');
  });
});
