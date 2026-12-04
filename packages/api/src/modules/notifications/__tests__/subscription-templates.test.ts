/**
 * S4.6: the subscriber's notices (`subscription.renewal_due`, `.past_due`, `.lapsed`, `.cancelled`), in both languages, under the copy
 * rules of the other notices (sentence case, no exclamation mark, no emoji, no shouting, a deep link). A plan is a status, never a
 * verification (D17): neither language may use the trust words. The registry must cover exactly the keys SQL queues.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { isNotificationKey, NOTIFICATION_LOCALES, renderNotification, SUBSCRIPTION_NOTIFICATION_KEYS, type NotificationLocale } from '../templates';
import { usesReservedTrustWord } from '../../../../../ui-web/src/badges/badge-meta';

const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';

const CASES: { key: string; vars: Record<string, unknown>; label: string }[] = [
  { key: 'subscription.renewal_due', vars: { days: 7 }, label: 'renewal due in 7 days' },
  { key: 'subscription.renewal_due', vars: { days: 1 }, label: 'renewal due tomorrow' },
  { key: 'subscription.past_due', vars: { grace_days: 7 }, label: 'past due' },
  { key: 'subscription.lapsed', vars: { paused: 3 }, label: 'lapsed with paused listings' },
  { key: 'subscription.lapsed', vars: { paused: 0 }, label: 'lapsed, nothing paused' },
  { key: 'subscription.cancelled', vars: {}, label: 'ended as asked' },
];

const EMOJI = /\p{Extended_Pictographic}/u;
const SHOUTING = /\b[A-Z]{3,}\b/;

describe('the registry', () => {
  it('knows the four subscription keys, exactly the ones SQL queues (`_subscription_tick`, `_mark_subscription_renewal`)', () => {
    expect([...SUBSCRIPTION_NOTIFICATION_KEYS]).toEqual([
      'subscription.renewal_due',
      'subscription.past_due',
      'subscription.lapsed',
      'subscription.cancelled',
    ]);
    for (const key of SUBSCRIPTION_NOTIFICATION_KEYS) expect(isNotificationKey(key)).toBe(true);
    const sql = readFileSync(join(__dirname, '../../../../../database/prisma/migrations/20261204200000_v2_subscriptions/migration.sql'), 'utf8');
    const queued = [...sql.matchAll(/'(subscription\.[a-z_]+)'/g)].map((m) => m[1]);
    expect([...new Set(queued)].sort()).toEqual([...SUBSCRIPTION_NOTIFICATION_KEYS].sort());
  });
});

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
      expect(usesReservedTrustWord(text), text).toBe(false);
    }
    expect(n.deep_link).toBe('/plan');
    expect(n.title.length).toBeGreaterThan(8);
    expect(n.title.length).toBeLessThanOrEqual(60);
    expect(n.body.length).toBeLessThanOrEqual(400);
  });

  it('says how long: the reminder names the days, the overdue notice names the grace', () => {
    expect(renderNotification('subscription.renewal_due', locale, { days: 7 }, ID).title).toContain('7');
    expect(renderNotification('subscription.renewal_due', locale, { days: 1 }, ID).title).not.toContain('1 ');
    expect(renderNotification('subscription.past_due', locale, { grace_days: 7 }, ID).body).toContain('7');
  });

  it('a lapse says how many listings were paused, only when some were', () => {
    const some = renderNotification('subscription.lapsed', locale, { paused: 3 }, ID);
    const none = renderNotification('subscription.lapsed', locale, { paused: 0 }, ID);
    expect(some.body).toContain('3');
    expect(none.body).not.toContain('3');
    if (locale === 'am') for (const n of [some, none]) expect(n.body).toMatch(/[ሀ-፿]/u);
  });
});

describe('variables are validated', () => {
  it('refuses a missing or impossible number', () => {
    expect(() => renderNotification('subscription.renewal_due', 'en', {}, ID)).toThrow();
    expect(() => renderNotification('subscription.renewal_due', 'en', { days: 0 }, ID)).toThrow();
    expect(() => renderNotification('subscription.past_due', 'en', { grace_days: -1 }, ID)).toThrow();
    expect(() => renderNotification('subscription.lapsed', 'en', { paused: 'many' }, ID)).toThrow();
  });
});
