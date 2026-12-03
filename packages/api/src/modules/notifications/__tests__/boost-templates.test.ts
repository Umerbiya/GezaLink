/**
 * S4.5: the lister's boost notices (`boost.started`, `boost.ending`, `boost.cancelled`), in both languages, under the copy rules of the
 * other notices (sentence case, no exclamation mark, no emoji, no shouting, the listing named, a deep link). A boost is a status, never a
 * verification (D17): neither language may use the trust words. The registry must cover exactly the keys SQL queues.
 */
import { describe, expect, it } from 'vitest';

import { BOOST_NOTIFICATION_KEYS, isNotificationKey, NOTIFICATION_LOCALES, renderNotification, type NotificationLocale } from '../templates';
import { usesReservedTrustWord } from '../../../../../ui-web/src/badges/badge-meta';

const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const TITLE = '2-bed apartment, Bole';

const CASES: { key: string; vars: Record<string, unknown>; label: string }[] = [
  ...(['premium', 'featured'] as const).flatMap((kind) => [
    { key: 'boost.started', vars: { listing_title: TITLE, kind }, label: `started: ${kind}` },
    { key: 'boost.ending', vars: { listing_title: TITLE, kind }, label: `ending: ${kind}` },
    { key: 'boost.cancelled', vars: { listing_title: TITLE, kind, days: 12 }, label: `cancelled with credit: ${kind}` },
    { key: 'boost.cancelled', vars: { listing_title: TITLE, kind, days: 3 }, label: `cancelled, the 3-day boundary: ${kind}` },
    { key: 'boost.cancelled', vars: { listing_title: TITLE, kind, days: 2 }, label: `cancelled, under the boundary: ${kind}` },
    { key: 'boost.cancelled', vars: { listing_title: TITLE, kind, days: 0 }, label: `cancelled, nothing left: ${kind}` },
  ]),
];

const EMOJI = /\p{Extended_Pictographic}/u;
const SHOUTING = /\b[A-Z]{3,}\b/;

describe('the registry', () => {
  it('knows the three boost keys, exactly the ones SQL queues (`_boost_tick`, `_cancel_boost_row`)', () => {
    expect([...BOOST_NOTIFICATION_KEYS]).toEqual(['boost.started', 'boost.ending', 'boost.cancelled']);
    for (const key of BOOST_NOTIFICATION_KEYS) expect(isNotificationKey(key)).toBe(true);
  });
});

describe.each(NOTIFICATION_LOCALES)('copy rules (%s)', (locale: NotificationLocale) => {
  it.each(CASES)('$label', ({ key, vars }) => {
    const n = renderNotification(key, locale, vars, ID);
    for (const text of [n.title, n.body]) {
      expect(text).not.toMatch(/[!！]/);
      expect(text).not.toMatch(EMOJI);
      expect(text.replace(TITLE, '')).not.toMatch(SHOUTING);
      expect(text).not.toMatch(/\s{2,}/);
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/undefined|null|\{|\}/);
      expect(usesReservedTrustWord(text), text).toBe(false);
    }
    expect(n.body).toContain(TITLE);
    expect(n.deep_link).toBe(`/owner/${ID}`);
    expect(n.title.length).toBeGreaterThan(8);
    expect(n.title.length).toBeLessThanOrEqual(60);
    expect(n.body.length).toBeLessThanOrEqual(400);
  });

  it('names the product in the language of the notice', () => {
    const premium = renderNotification('boost.started', locale, { listing_title: TITLE, kind: 'premium' }, ID);
    const featured = renderNotification('boost.started', locale, { listing_title: TITLE, kind: 'featured' }, ID);
    expect(premium.title).toContain(locale === 'en' ? 'Premium' : 'ፕሪሚየም');
    expect(featured.title).toContain(locale === 'en' ? 'Featured' : 'ተመራጭ');
    if (locale === 'am') for (const n of [premium, featured]) expect(n.body).toMatch(/[ሀ-፿]/u);
  });

  it('says what was credited only from 3 days up', () => {
    const credited = renderNotification('boost.cancelled', locale, { listing_title: TITLE, kind: 'premium', days: 12 }, ID);
    const none = renderNotification('boost.cancelled', locale, { listing_title: TITLE, kind: 'premium', days: 2 }, ID);
    expect(credited.body).toContain('12');
    expect(none.body).not.toContain('12');
    expect(none.body).toMatch(locale === 'en' ? /nothing was credited/i : /ክሬዲት አልተጨመረም/u);
  });
});

describe('variables are validated', () => {
  it('refuses a missing title, an unknown kind (a Refresh is never notified) and a negative day count', () => {
    expect(() => renderNotification('boost.started', 'en', { kind: 'premium' }, ID)).toThrow();
    expect(() => renderNotification('boost.started', 'en', { listing_title: TITLE, kind: 'refresh' }, ID)).toThrow();
    expect(() => renderNotification('boost.cancelled', 'en', { listing_title: TITLE, kind: 'premium', days: -1 }, ID)).toThrow();
  });
});
