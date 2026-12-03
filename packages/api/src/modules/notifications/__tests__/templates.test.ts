/**
 * S3.3: the `listing.approved` / `rejected` / `removed` templates, in both languages. The copy rules of spec `engagement.md` §5
 * are checked on every rendered string rather than reviewed by eye: sentence case, no exclamation mark, no emoji, no all-caps
 * word, the listing named, a deep link given, and the Amharic written in Ethiopic script with nothing left over from English.
 */
import { describe, expect, it } from 'vitest';

import { REJECTION_REASONS } from '../../listings/rules';
import {
  isNotificationKey,
  LISTING_NOTIFICATION_KEYS,
  NOTIFICATION_LOCALES,
  renderNotification,
  type NotificationLocale,
} from '../templates';

const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const TITLE = '2-bed apartment, Bole';

type Case = { key: string; vars: Record<string, unknown>; label: string };

const CASES: Case[] = [
  { key: 'listing.approved', vars: { listing_title: TITLE }, label: 'approved' },
  ...REJECTION_REASONS.map((code) => ({
    key: 'listing.rejected',
    vars: { listing_title: TITLE, reason_code: code, note: code === 'other' ? 'Add the floor plan' : null },
    label: `rejected: ${code}`,
  })),
  { key: 'listing.rejected', vars: { listing_title: TITLE, reason_code: 'poor_photos', note: 'The cover photo is dark' }, label: 'rejected with a note' },
  { key: 'listing.removed', vars: { listing_title: TITLE, reason: 'Photos are of another property.' }, label: 'removed' },
  { key: 'listing.slot_expiring', vars: { listing_title: TITLE, days: 7 }, label: 'slot expiring in 7 days' },
  { key: 'listing.slot_expiring', vars: { listing_title: TITLE, days: 1 }, label: 'slot expiring in 1 day' },
  { key: 'listing.slot_expiring', vars: { listing_title: TITLE, days: 0 }, label: 'slot expiring today' },
];

const EMOJI = /\p{Extended_Pictographic}/u;
const SHOUTING = /\b[A-Z]{3,}\b/;

describe.each(NOTIFICATION_LOCALES)('copy rules (%s)', (locale: NotificationLocale) => {
  it.each(CASES)('$label', ({ key, vars }) => {
    const n = renderNotification(key, locale, vars, ID);
    for (const text of [n.title, n.body]) {
      expect(text).not.toMatch(/[!！]/);
      expect(text).not.toMatch(EMOJI);
      expect(text).not.toMatch(SHOUTING);
      expect(text).not.toMatch(/\s{2,}/);
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/undefined|null|\{|\}/);
    }
    // the listing is named, and the deep link opens it
    expect(n.body).toContain(TITLE);
    expect(n.deep_link).toContain(ID);
    expect(n.title.length).toBeGreaterThan(8);
    expect(n.title.length).toBeLessThanOrEqual(40);
    expect(n.body.length).toBeLessThanOrEqual(400);
  });
});

describe('english', () => {
  it('starts with the fact and ends with the action', () => {
    const a = renderNotification('listing.approved', 'en', { listing_title: TITLE }, ID);
    expect(a.body.startsWith(`Your listing ${TITLE} was approved`)).toBe(true);
    expect(a.body.endsWith('search.')).toBe(true);
    const r = renderNotification('listing.rejected', 'en', { listing_title: TITLE, reason_code: 'duplicate' }, ID);
    expect(r.body).toBe(`Your listing ${TITLE} was not approved because it duplicates another listing. Edit the listing and submit it again.`);
    const x = renderNotification('listing.removed', 'en', { listing_title: TITLE, reason: 'Fake listing' }, ID);
    expect(x.body).toBe(`Your listing ${TITLE} was removed by a moderator. Reason: Fake listing. Review the reason before you post again.`);
  });

  it('puts the moderator note in, once, and not a stray empty one', () => {
    const withNote = renderNotification('listing.rejected', 'en', { listing_title: TITLE, reason_code: 'other', note: 'Add the floor plan' }, ID);
    expect(withNote.body.match(/Add the floor plan/g)).toHaveLength(1);
    expect(withNote.body).toContain('Moderator note: Add the floor plan.');
    const blank = renderNotification('listing.rejected', 'en', { listing_title: TITLE, reason_code: 'poor_photos', note: '   ' }, ID);
    expect(blank.body).not.toContain('Moderator note');
  });

  it('does not double the full stop when the reason already ends with one', () => {
    const n = renderNotification('listing.removed', 'en', { listing_title: TITLE, reason: 'Fake listing.' }, ID);
    expect(n.body).toContain('Reason: Fake listing. Review');
    expect(n.body).not.toContain('..');
  });
});

describe('amharic', () => {
  it.each(CASES)('is in Ethiopic script with nothing of the English template left: $label', ({ key, vars }) => {
    const n = renderNotification(key, 'am', vars, ID);
    for (const text of [n.title, n.body]) {
      // the listing's own title (and a moderator's note) is the lister's text; everything else must be Amharic
      const rest = text.replace(TITLE, '').replace('Add the floor plan', '').replace('The cover photo is dark', '').replace('Photos are of another property', '');
      expect(rest).not.toMatch(/[A-Za-z]/);
      expect(rest).toMatch(/[ሀ-፿]/);
    }
  });

  it('uses the Ethiopic full stop and never the Latin one outside the lister\'s own words', () => {
    const n = renderNotification('listing.rejected', 'am', { listing_title: 'Bole', reason_code: 'poor_photos' }, ID);
    expect(n.body.trim().endsWith('።')).toBe(true);
    expect(n.body).not.toContain('.');
  });
});

describe('deep links', () => {
  it('open the live listing for an approval and the lister\'s copy otherwise', () => {
    expect(renderNotification('listing.approved', 'en', { listing_title: TITLE }, ID).deep_link).toBe(`/listing/${ID}`);
    expect(renderNotification('listing.rejected', 'en', { listing_title: TITLE, reason_code: 'duplicate' }, ID).deep_link).toBe(`/owner/${ID}`);
    expect(renderNotification('listing.removed', 'en', { listing_title: TITLE, reason: 'x' }, ID).deep_link).toBe(`/owner/${ID}`);
    expect(renderNotification('listing.slot_expiring', 'en', { listing_title: TITLE, days: 7 }, ID).deep_link).toBe(`/owner/${ID}`);
  });
});

describe('validation', () => {
  it('refuses a key that is not registered (the worker is older than the job)', () => {
    expect(() => renderNotification('listing.expired', 'en', { listing_title: TITLE }, ID)).toThrow(/no template/);
    expect(isNotificationKey('listing.approved')).toBe(true);
    expect(isNotificationKey('listing.expired')).toBe(false);
  });

  it.each([
    ['listing.approved', {}],
    ['listing.approved', { listing_title: '   ' }],
    ['listing.rejected', { listing_title: TITLE }],
    ['listing.rejected', { listing_title: TITLE, reason_code: 'because' }],
    ['listing.removed', { listing_title: TITLE }],
    ['listing.removed', { listing_title: TITLE, reason: '' }],
  ])('refuses incomplete variables: %s %j', (key, vars) => {
    for (const locale of NOTIFICATION_LOCALES) expect(() => renderNotification(key, locale, vars, ID)).toThrow();
  });

  it('has a template for every reason code of the spec', () => {
    expect(REJECTION_REASONS).toHaveLength(8);
    for (const code of REJECTION_REASONS) {
      const en = renderNotification('listing.rejected', 'en', { listing_title: TITLE, reason_code: code, note: 'n' }, ID);
      const am = renderNotification('listing.rejected', 'am', { listing_title: TITLE, reason_code: code, note: 'n' }, ID);
      expect(en.body).not.toBe(am.body);
    }
    expect(LISTING_NOTIFICATION_KEYS).toHaveLength(4); // S4.4 added listing.slot_expiring
  });
});
