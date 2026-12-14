/**
 * S3.4: the `verification.*` templates, in both languages. The same copy rules as the listing templates (spec `engagement.md` §5)
 * are checked on every rendered string: sentence case, no exclamation mark, no emoji, no all-caps word, the badge named, a
 * deep link given, Amharic in Ethiopic script with nothing of English left. Plus the one rule that is new here: "verified" belongs
 * to the trust badges and is named only where a trust badge is meant.
 */
import { describe, expect, it } from 'vitest';

import { REJECTION_REASONS, REVOCATION_REASONS } from '../../identity/rules';
import {
  isNotificationKey,
  NOTIFICATION_KEYS,
  NOTIFICATION_LOCALES,
  renderNotification,
  VERIFICATION_DEEP_LINK,
  VERIFICATION_NOTIFICATION_KEYS,
  type NotificationLocale,
} from '../templates';

const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';

type Case = { key: string; vars: Record<string, unknown>; label: string };

const KINDS = ['identity', 'business_license'] as const;

const CASES: Case[] = KINDS.flatMap((kind) => [
  { key: 'verification.approved', vars: { kind, reason_code: null, note: 'internal' }, label: `approved ${kind}` },
  ...REJECTION_REASONS.map((code) => ({
    key: 'verification.rejected',
    vars: { kind, reason_code: code, note: code === 'other' ? 'Photograph the back too' : null },
    label: `rejected ${kind}: ${code}`,
  })),
  ...REVOCATION_REASONS.map((code) => ({
    key: 'verification.revoked',
    vars: { kind, reason_code: code, note: code === 'other' ? 'See the registry notice' : null },
    label: `revoked ${kind}: ${code}`,
  })),
  { key: 'verification.rejected', vars: { kind, reason_code: 'unreadable', note: 'The back is cut off' }, label: `rejected ${kind} with a note` },
  ...[0, 1, 7, 30].map((days) => ({ key: 'verification.expiring', vars: { kind, days }, label: `expiring ${kind} in ${days}` })),
  { key: 'verification.expired', vars: { kind }, label: `expired ${kind}` },
]);

const EMOJI = /\p{Extended_Pictographic}/u;
const SHOUTING = /\b[A-Z]{3,}\b/;

describe('the registry', () => {
  it('has the five verification keys beside the listing and order keys', () => {
    expect(VERIFICATION_NOTIFICATION_KEYS).toEqual([
      'verification.approved', 'verification.rejected', 'verification.revoked', 'verification.expiring', 'verification.expired',
    ]);
    expect(NOTIFICATION_KEYS).toHaveLength(45); // 4 listing + 5 verification + 5 order (S4.4) + 3 boost (S4.5) + 4 subscription (S4.6) + 3 viewing reminders (S5.3) + 8 viewing events + 7 offer events + 2 message (S5.5) + 1 saved search + 2 account (S6.2) + 1 account.deleted (R3.1)
    for (const key of NOTIFICATION_KEYS) expect(isNotificationKey(key)).toBe(true);
    expect(isNotificationKey('verification.pending')).toBe(false);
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
    expect(n.title.length).toBeLessThanOrEqual(40);
    expect(n.body.length).toBeLessThanOrEqual(400);
    expect(n.deep_link).toBe(VERIFICATION_DEEP_LINK);
    // the notice never carries an internal id or the moderator's private approval note
    expect(n.body).not.toContain(ID);
    expect(n.body).not.toContain('internal');
  });
});

describe('english', () => {
  it('starts with the fact and ends with the action', () => {
    expect(renderNotification('verification.approved', 'en', { kind: 'identity' }, ID)).toEqual({
      title: 'Your ID check was approved',
      body: 'Your ID check was approved and the Verified Owner badge now shows on your profile and listings. Open your profile to see it.',
      deep_link: VERIFICATION_DEEP_LINK,
    });
    expect(renderNotification('verification.approved', 'en', { kind: 'business_license' }, ID).body).toBe(
      'Your business licence was approved and the Verified Agency badge now shows on your agency page and listings. Open your profile to see it.',
    );
    expect(renderNotification('verification.rejected', 'en', { kind: 'identity', reason_code: 'name_mismatch' }, ID).body).toBe(
      'Your ID check was not approved because the name on the document does not match your account. Check the details and submit it again.',
    );
    expect(renderNotification('verification.revoked', 'en', { kind: 'business_license', reason_code: 'licence_lapsed' }, ID).body).toBe(
      'The Verified Agency badge was removed from your agency page and listings because the licence is no longer in force. Your listings stay live. Submit a new document to earn the badge again.',
    );
    expect(renderNotification('verification.expired', 'en', { kind: 'identity' }, ID).body).toBe(
      'The document behind your Verified Owner badge has expired, so the badge was removed. Your listings stay live. Submit the renewed document to earn it back.',
    );
  });

  it('says when the document ends in words that fit the number', () => {
    const body = (days: number) => renderNotification('verification.expiring', 'en', { kind: 'business_license', days }, ID).body;
    expect(body(30)).toContain('expires in 30 days');
    expect(body(7)).toContain('expires in 7 days');
    expect(body(1)).toContain('expires in 1 day.');
    expect(body(0)).toContain('expires today');
  });

  it('puts the moderator note in once, and not a stray empty one', () => {
    const withNote = renderNotification('verification.rejected', 'en', { kind: 'identity', reason_code: 'other', note: 'Photograph the back too' }, ID);
    expect(withNote.body.match(/Photograph the back too/g)).toHaveLength(1);
    expect(withNote.body).toContain('Moderator note: Photograph the back too.');
    const blank = renderNotification('verification.rejected', 'en', { kind: 'identity', reason_code: 'unreadable', note: '   ' }, ID);
    expect(blank.body).not.toContain('Moderator note');
    const none = renderNotification('verification.revoked', 'en', { kind: 'identity', reason_code: 'details_changed' }, ID);
    expect(none.body).not.toContain('Moderator note');
  });

  it('uses "verified" only in the name of a trust badge', () => {
    for (const { key, vars } of CASES) {
      const n = renderNotification(key, 'en', vars, ID);
      for (const m of `${n.title} ${n.body}`.matchAll(/verified/gi)) {
        const around = `${n.title} ${n.body}`.slice(Math.max(0, m.index! - 0), m.index! + 'Verified Owner'.length + 2);
        expect(around, key).toMatch(/Verified (Owner|Agency)/);
      }
    }
  });
});

describe('amharic', () => {
  it.each(CASES)('is in Ethiopic script with nothing of the English template left: $label', ({ key, vars }) => {
    const n = renderNotification(key, 'am', vars, ID);
    for (const text of [n.title, n.body]) {
      const rest = text.replace('Photograph the back too', '').replace('See the registry notice', '').replace('The back is cut off', '');
      expect(rest).not.toMatch(/[A-Za-z]/);
      expect(rest).toMatch(/[ሀ-፿]/);
    }
  });

  it("uses the Ethiopic full stop and never the Latin one outside the moderator's own words", () => {
    const n = renderNotification('verification.rejected', 'am', { kind: 'identity', reason_code: 'unreadable' }, ID);
    expect(n.body.trim().endsWith('።')).toBe(true);
    expect(n.body).not.toContain('.');
  });

  it('differs from the English for every reason code', () => {
    for (const code of REJECTION_REASONS) {
      const vars = { kind: 'identity', reason_code: code, note: 'n' };
      expect(renderNotification('verification.rejected', 'am', vars, ID).body).not.toBe(renderNotification('verification.rejected', 'en', vars, ID).body);
    }
    for (const code of REVOCATION_REASONS) {
      const vars = { kind: 'identity', reason_code: code, note: 'n' };
      expect(renderNotification('verification.revoked', 'am', vars, ID).body).not.toBe(renderNotification('verification.revoked', 'en', vars, ID).body);
    }
  });
});

describe('validation', () => {
  it.each([
    ['verification.approved', {}],
    ['verification.approved', { kind: 'phone' }],
    ['verification.rejected', { kind: 'identity' }],
    ['verification.rejected', { kind: 'identity', reason_code: 'because' }],
    ['verification.rejected', { kind: 'identity', reason_code: 'expired' }],
    ['verification.revoked', { kind: 'identity', reason_code: 'unreadable' }],
    ['verification.revoked', { kind: 'identity' }],
    ['verification.expiring', { kind: 'identity' }],
    ['verification.expiring', { kind: 'identity', days: -1 }],
    ['verification.expiring', { kind: 'identity', days: 1.5 }],
    ['verification.expired', {}],
  ])('refuses incomplete variables: %s %j', (key, vars) => {
    for (const locale of NOTIFICATION_LOCALES) expect(() => renderNotification(key, locale, vars, ID)).toThrow();
  });

  it('refuses a key that is not registered, so the drain retries rather than dropping the notice', () => {
    expect(() => renderNotification('verification.pending', 'en', { kind: 'identity' }, ID)).toThrow(/no template/);
  });
});
