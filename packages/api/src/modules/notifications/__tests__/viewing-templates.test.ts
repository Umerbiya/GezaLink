/**
 * S5.3: the viewing notices (`viewing.reminder_24h`, `.reminder_1h`, `.outcome_due`), in both languages, under the copy rules of the other
 * notices (sentence case, no exclamation mark, no emoji, no shouting, a deep link, the time in Addis Ababa). The registry must cover exactly the
 * keys SQL queues (`_viewing_tick`). The state changes of a viewing are cards in the thread, not notices, so they have no key here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { formatViewingWhen } from '../../engagement/rules';
import { isNotificationKey, NOTIFICATION_LOCALES, renderNotification, VIEWING_DEEP_LINK, VIEWING_NOTIFICATION_KEYS, type NotificationLocale } from '../templates';

const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const STARTS = '2026-12-08T07:00:00.000Z'; // 10:00 in Addis Ababa

const CASES = VIEWING_NOTIFICATION_KEYS.map((key) => ({ key, vars: { listing_title: 'Two bedroom in Bole', starts_at: STARTS }, label: key }));

const EMOJI = /\p{Extended_Pictographic}/u;
const SHOUTING = /\b[A-Z]{3,}\b/;

describe('the registry', () => {
  it('knows the three viewing keys, exactly the ones SQL queues (`_viewing_tick`)', () => {
    expect([...VIEWING_NOTIFICATION_KEYS]).toEqual(['viewing.reminder_24h', 'viewing.reminder_1h', 'viewing.outcome_due']);
    for (const key of VIEWING_NOTIFICATION_KEYS) expect(isNotificationKey(key)).toBe(true);
    const sql = readFileSync(join(__dirname, '../../../../../database/prisma/migrations/20261208100000_v2_viewings/migration.sql'), 'utf8');
    const queued = [...sql.matchAll(/'(viewing\.[a-z_0-9]+)'/g)].map((m) => m[1]);
    expect([...new Set(queued)].sort()).toEqual([...VIEWING_NOTIFICATION_KEYS].sort());
  });

  it('refuses variables that do not fit, so a job with a bad payload is retried and parked rather than sent half-empty', () => {
    expect(() => renderNotification('viewing.reminder_1h', 'en', { listing_title: 'x' }, ID)).toThrow();
    expect(() => renderNotification('viewing.reminder_1h', 'en', { starts_at: STARTS }, ID)).toThrow();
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
      expect(text).not.toMatch(/undefined|null|NaN|\{|\}/);
    }
    expect(n.title.length).toBeGreaterThan(8);
    expect(n.title.length).toBeLessThanOrEqual(60);
    expect(n.body.length).toBeLessThanOrEqual(400);
    expect(n.body).toContain('Two bedroom in Bole');
    expect(n.body).toContain(formatViewingWhen(STARTS, locale));
    expect(n.deep_link).toBe(VIEWING_DEEP_LINK(ID));
    expect(n.body).not.toContain(ID);
  });
});

describe('english', () => {
  it('starts with the fact and ends with the action, in Addis Ababa time', () => {
    expect(renderNotification('viewing.reminder_24h', 'en', CASES[0]!.vars, ID)).toEqual({
      title: 'Viewing tomorrow',
      body: 'Your viewing of Two bedroom in Bole is on Tue 8 Dec, 10:00. Open the viewing to see the location and your notes.',
      deep_link: `/viewings/${ID}`,
    });
    expect(renderNotification('viewing.outcome_due', 'en', CASES[2]!.vars, ID).body).toBe(
      'The viewing of Two bedroom in Bole on Tue 8 Dec, 10:00 has ended. Mark it as completed, or as a no-show if the visitor did not come.',
    );
  });
});

describe('formatViewingWhen', () => {
  it('reads the moment in UTC+3, rolling the day at 21:00 UTC', () => {
    expect(formatViewingWhen('2026-12-08T07:00:00Z', 'en')).toBe('Tue 8 Dec, 10:00');
    expect(formatViewingWhen('2026-12-08T21:30:00Z', 'en')).toBe('Wed 9 Dec, 00:30');
    expect(formatViewingWhen('2026-12-08T07:00:00Z', 'am')).toBe('ማክሰኞ ዲሴምበር 8፣ 10:00');
  });
  it('is empty for a value that is not a date', () => {
    expect(formatViewingWhen('soon', 'en')).toBe('');
  });
});
