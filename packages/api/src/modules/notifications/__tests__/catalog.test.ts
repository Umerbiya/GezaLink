/**
 * S5.5: the template catalog as a whole. Every key of Stages 3 to 5 is checked, in both languages, against the copy rules of spec
 * `engagement.md` §5 (no exclamation mark, no emoji, no shouting, the listing named, a deep link, Ethiopic script for Amharic), the placeholder
 * rules (a template names only what its key can fill) and the shape of the seed. The older per-family tests (`templates.test.ts`,
 * `verification-templates.test.ts`, ...) pin the exact wording of the keys of S3.3 to S5.3; this one is the net under all 44.
 */
import { describe, expect, it } from 'vitest';

import { NOTIFICATION_CHANNELS_OF, isNotificationLocked } from '@Gezalink/core-sdk/notifications';

import {
  channelsAreValid,
  describeNotification,
  fillTemplate,
  NOTIFICATION_KEYS,
  NOTIFICATION_LOCALES,
  notificationCategory,
  notificationChannels,
  notificationVariables,
  renderNotification,
  renderTemplate,
  seedRows,
  type NotificationKey,
} from '../templates';

const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const TITLE = '2-bed apartment, Bole';
const STARTS = '2026-12-10T07:30:00.000Z';
const person = { sender_name: 'Sara', listing_title: TITLE };

/** One valid variable bag per key. A new key without one fails the first test. */
const SAMPLES: Record<NotificationKey, Record<string, unknown>> = {
  'listing.approved': { listing_title: TITLE },
  'listing.rejected': { listing_title: TITLE, reason_code: 'poor_photos', note: 'The cover photo is dark' },
  'listing.removed': { listing_title: TITLE, reason: 'Photos are of another property.' },
  'listing.slot_expiring': { listing_title: TITLE, days: 3 },
  'verification.approved': { kind: 'identity' },
  'verification.rejected': { kind: 'identity', reason_code: 'unreadable', note: null },
  'verification.revoked': { kind: 'business_license', reason_code: 'licence_lapsed', note: null },
  'verification.expiring': { kind: 'identity', days: 7 },
  'verification.expired': { kind: 'business_license' },
  'order.confirmed': { reference: '7k3p9q' },
  'order.rejected': { reference: '7k3p9q', reason_code: 'amount_mismatch' },
  'order.refunded': { reference: '7k3p9q' },
  'order.expired': { reference: '7k3p9q' },
  'order.reminder': { reference: '7k3p9q' },
  'boost.started': { listing_title: TITLE, kind: 'premium' },
  'boost.ending': { listing_title: TITLE, kind: 'featured' },
  'boost.cancelled': { listing_title: TITLE, kind: 'premium', days: 5 },
  'subscription.renewal_due': { days: 3 },
  'subscription.past_due': { grace_days: 7 },
  'subscription.lapsed': { paused: 2 },
  'subscription.cancelled': {},
  'viewing.reminder_24h': { listing_title: TITLE, starts_at: STARTS },
  'viewing.reminder_1h': { listing_title: TITLE, starts_at: STARTS },
  'viewing.outcome_due': { listing_title: TITLE, starts_at: STARTS },
  'viewing.requested': { ...person, starts_at: STARTS },
  'viewing.rescheduled': { ...person, starts_at: STARTS },
  'viewing.confirmed': { ...person, starts_at: STARTS },
  'viewing.declined': { ...person },
  'viewing.cancelled': { ...person },
  'viewing.completed': { ...person },
  'viewing.no_show': { ...person },
  'viewing.expired': { ...person },
  'offer.submitted': { ...person, amount: '12000.00' },
  'offer.countered': { ...person, amount: 11000 },
  'offer.accepted': { ...person, amount: '11000' },
  'offer.declined': { ...person },
  'offer.withdrawn': { ...person },
  'offer.expired': { ...person },
  'offer.rescinded': { ...person },
  'message.new': { ...person, preview: 'Is it still available?', photo: false },
  'message.digest': { total: 3, threads: [{ counterpart_name: 'Sara', listing_title: TITLE, unread_count: 2 }, { counterpart_name: 'Abel', listing_title: 'Studio, Piassa', unread_count: 1 }] },
  'saved_search.alert': { search_name: '2 beds in Bole', count: 4 },
  'account.suspended': { reason: 'Repeated reports of misleading photos.' },
  'account.reinstated': {},
  'account.deleted': {},
};

const EMOJI = /\p{Extended_Pictographic}/u;
const SHOUTING = /\b[A-Z]{3,}\b/;
const ETHIOPIC = /[ሀ-፿]/;
const VERIFIED = /\b(un)?verified\b/i;
const VERIFIED_AM = /ያልተረጋገጠ|የተረጋገጠ|ተረጋገጠ|ተረጋግጧል|ተረጋግጦ|ተረጋግጠ/;

describe('the catalog', () => {
  it('has a sample for every key, and no sample for a key that does not exist', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...NOTIFICATION_KEYS].sort());
  });

  it.each(NOTIFICATION_KEYS)('%s: its channels exist for its category, and a locked category goes out on every channel it has', (key) => {
    expect(channelsAreValid(key)).toBe(true);
    const category = notificationCategory(key);
    for (const c of notificationChannels(key)) expect(NOTIFICATION_CHANNELS_OF[category]).toContain(c);
    if (isNotificationLocked(category)) expect(notificationChannels(key)).toContain('email');
  });

  it('puts the money and the account in the locked categories, and chat in none', () => {
    for (const key of NOTIFICATION_KEYS) {
      if (key.startsWith('order.') || key.startsWith('subscription.')) expect(notificationCategory(key), key).toBe('billing');
      if (key.startsWith('verification.')) expect(notificationCategory(key), key).toBe('security');
      if (key.startsWith('message.')) expect(notificationCategory(key), key).toBe('messages');
      if (key.startsWith('offer.')) expect(notificationCategory(key), key).toBe('offers');
    }
  });
});

describe.each(NOTIFICATION_LOCALES)('copy rules (%s)', (locale) => {
  it.each(NOTIFICATION_KEYS)('%s', (key) => {
    const note = renderTemplate(key, locale, SAMPLES[key], ID);
    for (const text of [note.title, note.body]) {
      expect(text).not.toMatch(/[!！]/);
      expect(text).not.toMatch(EMOJI);
      expect(text.replace(/\bETB\b/g, '')).not.toMatch(SHOUTING);
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/undefined|null|NaN|\{\{|\}\}/);
      expect(text).not.toMatch(/ {2,}/);
    }
    expect(note.title.length).toBeGreaterThan(5);
    expect(note.title.length).toBeLessThanOrEqual(120);
    // the key's deep link is a route, and one with an entity carries it
    expect(note.deep_link.startsWith('/')).toBe(true);
    expect(note.web_path.startsWith('/')).toBe(true);
    if (describeNotification(key).link.includes('{{entity_id}}')) expect(note.deep_link).toContain(ID);
  });

  // D17: "verified" is the trust badges' word. Only the verification notices name a trust badge; no other notice may say it.
  it.each(NOTIFICATION_KEYS)('%s says "verified" only when it names a trust badge', (key) => {
    const note = renderTemplate(key, locale, SAMPLES[key], ID);
    const text = `${note.title}\n${note.body}`;
    if (key.startsWith('verification.')) return;
    expect(text).not.toMatch(VERIFIED);
    // Amharic has one root for verified, confirmed and checked: it is fine where the English says confirmed or checked.
    if (locale === 'am') {
      const en = renderTemplate(key, 'en', SAMPLES[key], ID);
      if (!/confirm|check/i.test(`${en.title}\n${en.body}`)) expect(text).not.toMatch(VERIFIED_AM);
    }
  });

  it.each(NOTIFICATION_KEYS)('%s names the listing when it has one', (key) => {
    const vars = SAMPLES[key];
    if (!('listing_title' in vars) && key !== 'message.digest') return;
    const note = renderTemplate(key, locale, vars, ID);
    expect(`${note.title}\n${note.body}`).toContain(TITLE);
  });
});

describe('the words', () => {
  it.each(NOTIFICATION_KEYS)('%s: Amharic is Ethiopic with no Latin left over, and English has no Ethiopic', (key) => {
    const d = describeNotification(key);
    const strip = (t: string) => t.replace(/\{\{[a-z0-9_]+\}\}/g, '').replace(/Gezalink/g, '');
    for (const t of [d.copy.am.title, d.copy.am.body]) {
      expect(strip(t)).not.toMatch(/[A-Za-z]/);
    }
    // a chat push is the sender's own words (`{{line}}`), so only a body with a sentence of its own must be Ethiopic
    if (strip(d.copy.am.body).trim()) expect(d.copy.am.body).toMatch(ETHIOPIC);
    expect(`${d.copy.en.title}${d.copy.en.body}`).not.toMatch(ETHIOPIC);
  });

  it.each(NOTIFICATION_KEYS)('%s: a template names only the placeholders its key can fill', (key) => {
    const d = describeNotification(key);
    for (const locale of NOTIFICATION_LOCALES) {
      for (const t of [d.copy[locale].title, d.copy[locale].body]) {
        for (const m of t.matchAll(/\{\{([a-z0-9_]+)\}\}/g)) expect(d.variables, `${key} ${locale} {{${m[1]}}}`).toContain(m[1]);
      }
    }
    for (const t of [d.link, d.web]) {
      for (const m of t.matchAll(/\{\{([a-z0-9_]+)\}\}/g)) expect(m[1]).toBe('entity_id');
    }
  });

  it('keeps the arrays of a digest out of the placeholders, and derives its lines instead', () => {
    expect(notificationVariables('message.digest')).toEqual(['total', 'messages_word', 'thread_lines']);
    const note = renderNotification('message.digest', 'en', SAMPLES['message.digest'], '');
    expect(note.title).toBe('You have 3 unread messages on Gezalink');
    expect(note.body).toContain(`- Sara about ${TITLE}: 2 unread messages\n- Abel about Studio, Piassa: 1 unread message\n`);
    expect(note.deep_link).toBe('/inbox');
    expect(renderNotification('message.digest', 'en', SAMPLES['message.digest'], 'c1').deep_link).toBe('/inbox/c1');
  });

  it('turns an offer into its fact and its action, with the amount only when there is one', () => {
    expect(renderNotification('offer.submitted', 'en', { ...person, amount: '12000.00' }, ID).body).toBe('New offer of ETB 12,000. Open it to accept, counter or decline.');
    expect(renderNotification('offer.submitted', 'en', { ...person, amount: null }, ID).body).toBe('New offer. Open it to accept, counter or decline.');
    expect(renderNotification('offer.accepted', 'en', { ...person, amount: 11000 }, ID).body).toBe('Offer of ETB 11,000 accepted. Open the conversation to agree the next step.');
    expect(renderNotification('offer.accepted', 'am', { ...person, amount: 11000 }, ID).body).toContain('፦ ብር 11,000');
    expect(renderNotification('offer.countered', 'en', { ...person, amount: 11000.5 }, ID).title).toBe(`Sara · ${TITLE}`);
  });

  it('turns a viewing event into its fact and its action, with the time only when there is one', () => {
    expect(renderNotification('viewing.requested', 'en', { ...person, starts_at: STARTS }, ID).body).toBe(
      'Viewing requested, from Thu 10 Dec, 10:30. Open it to confirm a time or propose others.',
    );
    expect(renderNotification('viewing.requested', 'en', person, ID).body).toBe('Viewing requested. Open it to confirm a time or propose others.');
    expect(renderNotification('viewing.confirmed', 'en', { ...person, starts_at: STARTS }, ID).body).toBe(
      'Viewing confirmed for Thu 10 Dec, 10:30. Open it to see the location.',
    );
  });

  it('shortens nothing itself, says "Sent a photo" for a photo with no caption, and opens the thread', () => {
    const photo = renderNotification('message.new', 'en', { ...person, preview: '', photo: true }, ID);
    expect(photo).toEqual({ title: `Sara · ${TITLE}`, body: 'Sent a photo', deep_link: `/inbox/${ID}` });
    expect(renderNotification('message.new', 'am', { ...person, preview: '  ', photo: true }, ID).body).toBe('ፎቶ ልከዋል');
    expect(renderNotification('message.new', 'en', { ...person, preview: 'a  b\n\nc', photo: false }, ID).body).toBe('a b c');
  });

  it('counts the new properties of a saved search, singular and plural', () => {
    expect(renderNotification('saved_search.alert', 'en', { search_name: 'Bole', count: 1 }, ID).body).toContain('1 new property that match');
    expect(renderNotification('saved_search.alert', 'en', { search_name: 'Bole', count: 4 }, ID).body).toContain('4 new properties that match');
  });
});

describe('rendering', () => {
  it('uses the wording of a table row when one is given, and the code default when not', () => {
    const row = { title: 'Edited {{listing_title}}', body: 'Edited body for {{listing_title}}.' };
    expect(renderTemplate('listing.approved', 'en', { listing_title: TITLE }, ID, row)).toMatchObject({
      title: `Edited ${TITLE}`,
      body: `Edited body for ${TITLE}.`,
      deep_link: `/listing/${ID}`,
      web_path: `/listings/${ID}`,
    });
    expect(renderTemplate('listing.approved', 'en', { listing_title: TITLE }, ID, null).title).toBe('Your listing is live');
  });

  it('refuses a template slot with no value rather than sending a blank', () => {
    expect(() => renderTemplate('listing.approved', 'en', { listing_title: TITLE }, ID, { title: 'x', body: 'About {{nonsense}}' })).toThrow(/nonsense/);
    expect(() => fillTemplate('{{a}} {{b}}', { a: '1' })).toThrow(/\{\{b\}\}/);
  });

  it('does not expand a placeholder that arrives inside a value (a title is the lister\'s own words)', () => {
    const note = renderTemplate('listing.approved', 'en', { listing_title: 'Sneaky {{listing_title}} {{x}}' }, ID);
    expect(note.body).toContain('Sneaky {{listing_title}} {{x}}');
  });

  it('refuses variables that do not fit the key, and a key that does not exist', () => {
    expect(() => renderNotification('listing.approved', 'en', {}, ID)).toThrow();
    expect(() => renderNotification('offer.submitted', 'en', { sender_name: 'Sara' }, ID)).toThrow();
    expect(() => renderNotification('message.new', 'en', { ...person, preview: 'x' }, ID)).toThrow();
    expect(() => renderNotification('listing.nonsense', 'en', {}, ID)).toThrow(/no template/);
  });
});

describe('the seed', () => {
  const rows = seedRows();

  it('has a row per key, language and channel: the in-app copy (or the push copy of a push-only key) and an email row where the key emails', () => {
    for (const key of NOTIFICATION_KEYS) {
      const channels = notificationChannels(key);
      const mine = rows.filter((r) => r.key === key);
      const want = [...(channels.includes('in_app') ? ['in_app'] : channels.includes('push') ? ['push'] : []), ...(channels.includes('email') ? ['email'] : [])];
      for (const locale of NOTIFICATION_LOCALES) {
        expect(mine.filter((r) => r.locale === locale).map((r) => r.channel).sort(), `${key} ${locale}`).toEqual([...want].sort());
      }
    }
    expect(rows).toHaveLength(126);
  });

  it('declares every placeholder its words use, and nothing the trigger would refuse', () => {
    for (const r of rows) {
      for (const m of `${r.title}\n${r.body}`.matchAll(/\{\{([a-z0-9_]+)\}\}/g)) expect(r.variables, `${r.key} ${r.channel} ${r.locale}`).toContain(m[1]);
      expect(`${r.title}\n${r.body}`).not.toMatch(/[!！]/);
      expect(`${r.title}\n${r.body}`).not.toMatch(EMOJI);
    }
  });
});
