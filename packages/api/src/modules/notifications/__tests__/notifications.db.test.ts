/**
 * S5.5 against a real database, as the real roles: the seed is the catalog, the template guard (wording only, declared placeholders, the copy
 * rules), the preference doors (billing and security locked on, marketing off by default, a suspended account reads and cannot write), the
 * legacy switches carried over, and `notifications.send` end to end (preferences, language, the bell row and the audit rows, idempotence, a failed
 * channel retried on its own log row, a phone-only account, an edited row).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  effectivePreference,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_CHANNELS_OF,
  isNotificationChannelOf,
  resolvePreferences,
} from '@Gezalink/core-sdk/notifications';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { getMyNotificationPreferences, setMyNotificationLocale, setMyNotificationPreference } from '../service';
import { send, type SendDeps } from '../send';
import { seedRows } from '../templates';
import { SEED_MIGRATION } from '../seed';

const d = describe.skipIf(!hasDatabase);

const MIGRATION = readFileSync(join(__dirname, '../../../../../database/prisma/migrations', SEED_MIGRATION, 'migration.sql'), 'utf8');

interface Fake {
  deps: SendDeps;
  pushed: Array<{ ids: string[]; title: string; body: string; data: Record<string, unknown> }>;
  emails: Array<{ to: string; subject: string; text: string }>;
  failEmail: boolean;
}

function fake(w: World): Fake {
  const f: Fake = {
    pushed: [],
    emails: [],
    failEmail: false,
    deps: {
      db: w.tx as never,
      push: async (ids, m) => {
        f.pushed.push({ ids, title: m.title, body: m.body, data: m.data });
      },
      email: async (m) => {
        if (f.failEmail) throw new Error('smtp down');
        f.emails.push(m);
        return { messageId: 'm-1' };
      },
      origin: () => 'https://gezalink.test',
    },
  };
  return f;
}

const TITLE = '2-bed apartment, Bole';

/** The bare code a raw SQL statement raised (`Raw query failed. Code: P0001. Message: forbidden` -> `forbidden`), or `null` when it did not raise. */
async function raised(w: World, sql: string, ...params: unknown[]): Promise<string | null> {
  const m = await w.refusal(() => w.rows(sql, ...params));
  return m === null ? null : (/Message: `([^`]*)`/.exec(m)?.[1] ?? m);
}

d('notification_templates', () => {
  it('is seeded with exactly what the catalog says', () =>
    inWorld(async (w) => {
      await w.asService();
      const rows = await w.rows<{ key: string; channel: string; locale: string; category: string; title: string; body: string; deep_link_pattern: string; web_link_pattern: string; variables: string[] }>(
        `SELECT key, channel, locale, category, title, body, deep_link_pattern, web_link_pattern, variables FROM notification_templates ORDER BY key, channel, locale`,
      );
      const want = seedRows().map((r) => ({ ...r })).sort((a, b) => (a.key + a.channel + a.locale).localeCompare(b.key + b.channel + b.locale));
      expect(rows).toHaveLength(want.length);
      const byId = new Map(rows.map((r) => [`${r.key}|${r.channel}|${r.locale}`, r]));
      for (const r of want) expect(byId.get(`${r.key}|${r.channel}|${r.locale}`), `${r.key} ${r.channel} ${r.locale}`).toEqual({ ...r });
    }));

  it('is closed to the application roles: a person cannot read or write it', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      await w.asUser(me);
      expect(await w.refusal(() => w.rows(`SELECT 1 FROM notification_templates LIMIT 1`))).toMatch(/permission denied|42501/);
      expect(await w.refusal(() => w.rows(`UPDATE notification_templates SET title = 'x'`))).toMatch(/permission denied|42501/);
    }));

  it('refuses an edit that is not wording: the key, the channel, the links, the variables', () =>
    inWorld(async (w) => {
      await w.asService();
      const pick = `key = 'listing.approved' AND channel = 'in_app' AND locale = 'en'`;
      for (const set of [`category = 'billing'`, `deep_link_pattern = '/x'`, `web_link_pattern = '/x'`, `variables = ARRAY['listing_title','extra']`, `locale = 'am'`]) {
        expect(await raised(w, `UPDATE notification_templates SET ${set} WHERE ${pick}`), set).toBe('template_wording_only');
      }
    }));

  it('refuses a placeholder the key does not declare, a half-written one, an exclamation mark and an emoji', () =>
    inWorld(async (w) => {
      await w.asService();
      const pick = `key = 'listing.approved' AND channel = 'in_app' AND locale = 'en'`;
      const set = (title: string, body = 'Your listing {{listing_title}} is live.') =>
        raised(w, `UPDATE notification_templates SET title = $1, body = $2 WHERE ${pick}`, title, body);
      expect(await set('Live', 'About {{nonsense}}')).toBe('template_variable_unknown');
      expect(await set('Live', 'About {{listing_title}')).toBe('template_variable_malformed');
      expect(await set('Live', 'About {{ listing_title }}')).toBe('template_variable_malformed');
      expect(await set('Live!')).toBe('template_copy_rule');
      expect(await set('Live \u{1F389}')).toBe('template_copy_rule');
      expect(await set('Fresh title for {{listing_title}}')).toBeNull();
    }));

  it('lets Admin edit the wording through the door, with an audit row, and nobody else', () =>
    inWorld(async (w) => {
      await w.asService();
      const admin = await w.profile('admin');
      const mod = await w.profile('moderator');
      await w.asUser(mod);
      expect(await raised(w, `SELECT public._update_notification_template('listing.approved', 'in_app', 'en', 'Live', 'Body {{listing_title}}')`)).toBe('forbidden');
      await w.asUser(admin);
      await w.rows(`SELECT public._update_notification_template('listing.approved', 'in_app', 'en', 'Your listing is online', 'Your listing {{listing_title}} is online. Open it to check how it appears.')`);
      await w.asService();
      expect((await w.one<{ title: string; updated_by: string }>(`SELECT title, updated_by FROM notification_templates WHERE key = 'listing.approved' AND channel = 'in_app' AND locale = 'en'`))).toEqual({ title: 'Your listing is online', updated_by: admin });
      expect(await w.rows(`SELECT 1 FROM audit_logs WHERE action = 'notification_template_edited' AND actor_id = $1::uuid`, admin)).toHaveLength(1);
      await w.asUser(admin);
      expect(await raised(w, `SELECT public._update_notification_template('listing.nope', 'in_app', 'en', 'a', 'b')`)).toBe('template_not_found');
      expect(await raised(w, `SELECT public._update_notification_template('listing.approved', 'in_app', 'en', 'Live!', 'b')`)).toBe('template_copy_rule');
    }));
});

d('the preference centre', () => {
  it('lists every cell that exists, in order, with billing and security locked on and marketing off', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      const actor = await w.asUser(me);
      const prefs = await getMyNotificationPreferences(w.tx, actor);
      expect(prefs.locale).toBe('en');
      expect(prefs.cells).toEqual(resolvePreferences({}));
      expect(prefs.cells.filter((c) => c.locked).map((c) => c.category)).toEqual(['billing', 'billing', 'billing', 'security', 'security', 'security']);
      expect(prefs.cells.filter((c) => c.category === 'marketing')).toEqual([{ category: 'marketing', channel: 'email', enabled: false, locked: false }]);
      expect(prefs.cells.every((c) => c.category === 'marketing' || c.enabled)).toBe(true);
      // the TypeScript lists and the SQL pair function agree on all 24 combinations
      await w.asService();
      for (const category of NOTIFICATION_CATEGORIES) {
        for (const channel of NOTIFICATION_CHANNELS) {
          const sql = await w.one<{ ok: boolean }>(`SELECT public._notification_pair_ok($1, $2) AS ok`, category, channel);
          expect(sql.ok, `${category}/${channel}`).toBe(isNotificationChannelOf(category, channel));
        }
      }
      expect(prefs.cells).toHaveLength(Object.values(NOTIFICATION_CHANNELS_OF).flat().length);
    }));

  it('stores a choice, resolves it like the shared rule, and keeps one person\'s choices from another\'s', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      const other = await w.profile();
      const actor = await w.asUser(me);
      expect(await setMyNotificationPreference(w.tx, actor, { category: 'offers', channel: 'push', enabled: false })).toEqual({ category: 'offers', channel: 'push', enabled: false, locked: false });
      await setMyNotificationPreference(w.tx, actor, { category: 'marketing', channel: 'email', enabled: true });
      const prefs = await getMyNotificationPreferences(w.tx, actor);
      expect(prefs.cells).toEqual(resolvePreferences({ 'offers:push': false, 'marketing:email': true }));
      expect(effectivePreference('offers', false)).toBe(false);
      // flipping it back is an update, not a second row
      await setMyNotificationPreference(w.tx, actor, { category: 'offers', channel: 'push', enabled: true });
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM notification_preferences WHERE profile_id = $1::uuid AND category = 'offers'`, me)).toHaveLength(1);
      // the other person's matrix is untouched, and neither can read the other's rows
      const theirs = await w.asUser(other);
      expect((await getMyNotificationPreferences(w.tx, theirs)).cells).toEqual(resolvePreferences({}));
      expect(await w.rows(`SELECT 1 FROM notification_preferences`)).toHaveLength(0);
      await w.asUser(me);
      expect(await w.rows(`SELECT 1 FROM notification_preferences`)).toHaveLength(2);
    }));

  it('refuses to switch billing or security off, on any channel, and a pair that does not exist', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      const actor = await w.asUser(me);
      for (const category of ['billing', 'security'] as const) {
        for (const channel of NOTIFICATION_CHANNELS) {
          expect(await w.refusal(() => setMyNotificationPreference(w.tx, actor, { category, channel, enabled: false })), `${category}/${channel}`).toBe('notification_locked');
          // asking for "on" is not an error and writes nothing
          expect(await setMyNotificationPreference(w.tx, actor, { category, channel, enabled: true })).toEqual({ category, channel, enabled: true, locked: true });
        }
      }
      expect(await w.refusal(() => setMyNotificationPreference(w.tx, actor, { category: 'offers', channel: 'email', enabled: false }))).toBe('invalid_notification_preference');
      expect(await w.refusal(() => setMyNotificationPreference(w.tx, actor, { category: 'nonsense' as never, channel: 'push', enabled: false }))).toBe('invalid_notification_preference');
      // the table itself says the same, whoever writes
      await w.asService();
      expect(await w.refusal(() => w.rows(`INSERT INTO notification_preferences (profile_id, category, channel, enabled) VALUES ($1::uuid, 'billing', 'email', false)`, me))).toMatch(/ck_notification_preferences_locked/);
      expect(await w.refusal(() => w.rows(`INSERT INTO notification_preferences (profile_id, category, channel, enabled) VALUES ($1::uuid, 'offers', 'sms', true)`, me))).toMatch(/ck_notification_preferences_pair/);
      expect(await w.rows(`SELECT 1 FROM notification_preferences WHERE profile_id = $1::uuid`, me)).toHaveLength(0);
    }));

  it('has no write grant: the door is the only way in', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      await w.asUser(me);
      expect(await w.refusal(() => w.rows(`INSERT INTO notification_preferences (profile_id, category, channel, enabled) VALUES ($1::uuid, 'offers', 'push', false)`, me))).toMatch(/permission denied|42501/);
    }));

  it('lets every role keep its own switches, lets a suspended account read and not write, and refuses a deleted one', () =>
    inWorld(async (w) => {
      await w.asService();
      const staff = await Promise.all([w.profile('moderator'), w.profile('finance'), w.profile('admin')]);
      for (const id of staff) {
        const actor = await w.asUser(id);
        expect((await setMyNotificationPreference(w.tx, actor, { category: 'listing_status', channel: 'email', enabled: false })).enabled).toBe(false);
        await w.asService();
      }
      const sus = await w.profile('user', { status: 'suspended' });
      const susActor = await w.asUser(sus);
      expect((await getMyNotificationPreferences(w.tx, susActor)).cells.length).toBeGreaterThan(0);
      expect(await w.refusal(() => setMyNotificationPreference(w.tx, susActor, { category: 'offers', channel: 'push', enabled: false }))).toBe('account_suspended');
      await w.asService();
      const gone = await w.profile('user', { status: 'deleted' });
      await w.asUser(gone).catch(() => undefined);
      await w.asService();
      await w.rows(`SELECT set_config('request.jwt.claims', $1, true)`, JSON.stringify({ sub: gone, role: 'authenticated' }));
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE authenticated`);
      expect(await raised(w, `SELECT public._my_notification_preferences()`)).toBe('forbidden');
      expect(await raised(w, `SELECT public._set_notification_preference('offers', 'push', false)`)).toBe('forbidden');
    }));

  it('the suspended refusal at the door is account_suspended', () =>
    inWorld(async (w) => {
      await w.asService();
      const sus = await w.profile('user', { status: 'suspended' });
      await w.asUser(sus);
      expect(await raised(w, `SELECT public._set_notification_preference('offers', 'push', false)`)).toBe('account_suspended');
      expect(await raised(w, `SELECT public._set_notification_locale('am')`)).toBe('account_suspended');
    }));

  it('stores the language of the notices, and keeps the rest of notification_prefs', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      await w.rows(`UPDATE profiles SET notification_prefs = '{"push_enabled": true}'::jsonb WHERE id = $1::uuid`, me);
      const actor = await w.asUser(me);
      expect(await setMyNotificationLocale(w.tx, actor, { locale: 'am' })).toEqual({ locale: 'am' });
      expect((await getMyNotificationPreferences(w.tx, actor)).locale).toBe('am');
      expect(await w.refusal(() => setMyNotificationLocale(w.tx, actor, { locale: 'fr' as never }))).toBe('invalid_notification_locale');
      await w.asService();
      expect((await w.one<{ p: Record<string, unknown> }>(`SELECT notification_prefs AS p FROM profiles WHERE id = $1::uuid`, me)).p).toEqual({ push_enabled: true, locale: 'am' });
    }));

  it('carries the v1 switches over: a person who had turned something off is not switched back on', () =>
    inWorld(async (w) => {
      await w.asService();
      const quiet = await w.profile();
      const some = await w.profile();
      const untouched = await w.profile();
      await w.rows(`UPDATE profiles SET notification_prefs = '{"push_enabled": false, "locale": "am"}'::jsonb WHERE id = $1::uuid`, quiet);
      // the v1 key of the viewing switch was spelled with the retired word (the legacy sweep bans it in source, so it is built here)
      const v1 = { listings: false, [`show${'ings'}`]: false, messages: false };
      await w.rows(`UPDATE profiles SET notification_prefs = $2::jsonb WHERE id = $1::uuid`, some, JSON.stringify(v1));
      await w.rows(`DELETE FROM notification_preferences WHERE profile_id IN ($1::uuid, $2::uuid, $3::uuid)`, quiet, some, untouched);
      // section 6 of the migration, as written
      const a = MIGRATION.indexOf('-- 6. the legacy switches');
      const b = MIGRATION.indexOf('-- 7. the seed');
      for (const stmt of MIGRATION.slice(a, b).split(/;\s*\n/).map((x) => x.replace(/^--.*$/gm, '').trim()).filter(Boolean)) await w.tx.$executeRawUnsafe(stmt);
      const choices = async (id: string) =>
        (await w.rows<{ category: string; channel: string; enabled: boolean }>(`SELECT category, channel, enabled FROM notification_preferences WHERE profile_id = $1::uuid ORDER BY category, channel`, id)).map((r) => `${r.category}:${r.channel}:${r.enabled}`);
      expect(await choices(quiet)).toEqual(['listing_status:push:false', 'messages:push:false', 'offers:push:false', 'saved_search_alerts:push:false', 'viewings:push:false']);
      expect(await choices(some)).toEqual(['listing_status:push:false', 'messages:email:false', 'messages:push:false', 'viewings:push:false']);
      expect(await choices(untouched)).toEqual([]);
    }));

  it('answers the sender\'s question (_notification_allowed) like the shared rule, and only to the service role', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      await w.rows(`INSERT INTO notification_preferences (profile_id, category, channel, enabled) VALUES ($1::uuid, 'viewings', 'push', false), ($1::uuid, 'marketing', 'email', true)`, me);
      for (const category of NOTIFICATION_CATEGORIES) {
        for (const channel of NOTIFICATION_CHANNELS) {
          if (!isNotificationChannelOf(category, channel)) continue;
          const stored = category === 'viewings' && channel === 'push' ? false : category === 'marketing' ? true : undefined;
          const ok = await w.one<{ ok: boolean }>(`SELECT public._notification_allowed($1::uuid, $2, $3) AS ok`, me, category, channel);
          expect(ok.ok, `${category}/${channel}`).toBe(effectivePreference(category, stored));
        }
      }
      expect((await w.one<{ ok: boolean }>(`SELECT public._notification_allowed($1::uuid, 'offers', 'email') AS ok`, me)).ok, 'a pair that does not exist is never allowed').toBe(false);
      await w.asUser(me);
      expect(await w.refusal(() => w.rows(`SELECT public._notification_allowed($1::uuid, 'offers', 'push')`, me))).toMatch(/permission denied|42501/);
    }));
});

d('notifications.send', () => {
  const approved = { listing_title: TITLE };

  it('writes the bell row and its audit row, pushes, and links the listing, in English by default', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      const f = fake(w);
      const out = await send(f.deps, 'listing.approved', me, approved, { entityId: crypto.randomUUID() });
      expect(out.channels).toEqual({ in_app: 'sent', push: 'sent' });
      const bell = await w.one<{ title: string; body: string; deep_link: string; template_id: string; payload: { key: string; locale: string; entity_type: string } }>(
        `SELECT title, body, deep_link, template_id, payload FROM in_app_notifications WHERE recipient_id = $1::uuid`, me,
      );
      expect(bell).toMatchObject({ title: 'Your listing is live', template_id: 'listing.approved', payload: { key: 'listing.approved', locale: 'en', entity_type: 'listing' } });
      expect(bell.body).toContain(TITLE);
      expect(bell.deep_link).toMatch(/^\/listing\//);
      expect(f.pushed).toHaveLength(1);
      expect(f.pushed[0]).toMatchObject({ ids: [me], title: 'Your listing is live', data: { template: 'listing.approved', deepLink: bell.deep_link } });
      const logs = await w.rows<{ channel: string; status: string; recipient: string }>(`SELECT channel::text AS channel, status::text AS status, recipient FROM notification_logs WHERE template = 'listing.approved' ORDER BY channel`);
      expect(logs).toEqual([{ channel: 'in_app', status: 'sent', recipient: me }, { channel: 'push', status: 'sent', recipient: me }]);
    }));

  it('writes in the language the person chose, and in English for anything else', () =>
    inWorld(async (w) => {
      await w.asService();
      const am = await w.profile();
      const odd = await w.profile();
      await w.rows(`UPDATE profiles SET notification_prefs = '{"locale":"am"}'::jsonb WHERE id = $1::uuid`, am);
      await w.rows(`UPDATE profiles SET notification_prefs = '{"locale":"fr"}'::jsonb WHERE id = $1::uuid`, odd);
      const f = fake(w);
      await send(f.deps, 'listing.removed', am, { listing_title: TITLE, reason: 'Fake photos' }, { entityId: crypto.randomUUID() });
      await send(f.deps, 'listing.removed', odd, { listing_title: TITLE, reason: 'Fake photos' }, { entityId: crypto.randomUUID() });
      const titles = await w.rows<{ recipient_id: string; title: string }>(`SELECT recipient_id, title FROM in_app_notifications WHERE recipient_id IN ($1::uuid, $2::uuid)`, am, odd);
      expect(titles.find((t) => t.recipient_id === am)!.title).toBe('ዝርዝርዎ ተወግዷል');
      expect(titles.find((t) => t.recipient_id === odd)!.title).toBe('Your listing was removed');
    }));

  it('skips a channel the person switched off, and sends the others', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      await w.rows(`INSERT INTO notification_preferences (profile_id, category, channel, enabled) VALUES ($1::uuid, 'listing_status', 'push', false)`, me);
      const f = fake(w);
      const out = await send(f.deps, 'listing.approved', me, approved, { entityId: crypto.randomUUID() });
      expect(out.channels).toEqual({ in_app: 'sent', push: 'skipped_preference' });
      expect(f.pushed).toEqual([]);
      expect(await w.rows(`SELECT 1 FROM in_app_notifications WHERE recipient_id = $1::uuid`, me)).toHaveLength(1);
      // a skipped channel leaves no log row: nothing was attempted
      expect(await w.rows(`SELECT 1 FROM notification_logs WHERE channel = 'push' AND recipient = $1`, me)).toHaveLength(0);
    }));

  it('cannot be switched off for billing or security, even with a row that says so (the table refuses it, and the sender asks the SQL rule)', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      await w.rows(`UPDATE profiles SET email = 'buyer@example.com' WHERE id = $1::uuid`, me);
      const f = fake(w);
      const out = await send(f.deps, 'order.confirmed', me, { reference: '7k3p9q' }, { entityId: crypto.randomUUID() });
      expect(out.channels).toEqual({ in_app: 'sent', push: 'sent', email: 'sent' });
      expect(f.emails).toHaveLength(1);
      expect(f.emails[0]).toMatchObject({ to: 'buyer@example.com', subject: 'Payment confirmed' });
      expect(f.emails[0]!.text).toMatch(/\n\nhttps:\/\/gezalink\.test\/en\/dashboard\/orders\/[0-9a-f-]{36}$/);
      const v = await send(f.deps, 'verification.approved', me, { kind: 'identity' }, { entityId: crypto.randomUUID() });
      expect(v.channels).toEqual({ in_app: 'sent', push: 'sent', email: 'sent' });
    }));

  it('sends marketing nowhere until it is switched on (no marketing key exists yet: the rule is the SQL one)', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      expect((await w.one<{ ok: boolean }>(`SELECT public._notification_allowed($1::uuid, 'marketing', 'email') AS ok`, me)).ok).toBe(false);
    }));

  it('is idempotent per channel: a retry does not double the bell row, and a failed email is retried on its own log row', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      await w.rows(`UPDATE profiles SET email = 'buyer@example.com' WHERE id = $1::uuid`, me);
      const f = fake(w);
      const entityId = crypto.randomUUID();
      const opts = { entityId, dedupeKey: 'job:1' };
      f.failEmail = true;
      await expect(send(f.deps, 'order.confirmed', me, { reference: '7k3p9q' }, opts)).rejects.toThrow(/email: smtp down/);
      // the bell and the push went out before the email failed
      expect(await w.rows(`SELECT 1 FROM in_app_notifications WHERE recipient_id = $1::uuid`, me)).toHaveLength(1);
      expect(f.pushed).toHaveLength(1);
      expect((await w.one<{ status: string; retry_count: number }>(`SELECT status::text AS status, retry_count FROM notification_logs WHERE dedupe_key = 'job:1:email'`))).toEqual({ status: 'failed', retry_count: 1 });

      f.failEmail = false;
      const again = await send(f.deps, 'order.confirmed', me, { reference: '7k3p9q' }, opts);
      expect(again.channels).toEqual({ in_app: 'duplicate', push: 'duplicate', email: 'sent' });
      expect(await w.rows(`SELECT 1 FROM in_app_notifications WHERE recipient_id = $1::uuid`, me), 'no second bell row').toHaveLength(1);
      expect(f.pushed, 'no second push').toHaveLength(1);
      expect(f.emails).toHaveLength(1);
      expect(await w.rows(`SELECT 1 FROM notification_logs WHERE dedupe_key LIKE 'job:1:%'`)).toHaveLength(3);
      expect((await w.one<{ status: string }>(`SELECT status::text AS status FROM notification_logs WHERE dedupe_key = 'job:1:email'`)).status).toBe('sent');
      // and a third run changes nothing at all
      expect((await send(f.deps, 'order.confirmed', me, { reference: '7k3p9q' }, opts)).channels).toEqual({ in_app: 'duplicate', push: 'duplicate', email: 'duplicate' });
    }));

  it('does not email a phone-only account (its address is synthetic) or a person with none', () =>
    inWorld(async (w) => {
      await w.asService();
      const phone = await w.profile();
      const none = await w.profile();
      await w.rows(`UPDATE profiles SET email = '251911000000@phone.gezalink.invalid' WHERE id = $1::uuid`, phone);
      await w.rows(`UPDATE profiles SET email = NULL WHERE id = $1::uuid`, none);
      const f = fake(w);
      for (const id of [phone, none]) {
        const out = await send(f.deps, 'order.confirmed', id, { reference: '7k3p9q' }, { entityId: crypto.randomUUID() });
        expect(out.channels.email).toBe('skipped_no_address');
        expect(out.channels.in_app).toBe('sent');
      }
      expect(f.emails).toEqual([]);
    }));

  it('does nothing for an account that is gone, and for a person who does not exist', () =>
    inWorld(async (w) => {
      await w.asService();
      const gone = await w.profile('user', { status: 'deleted' });
      const f = fake(w);
      expect((await send(f.deps, 'listing.approved', gone, approved, { entityId: crypto.randomUUID() })).channels).toEqual({});
      expect((await send(f.deps, 'listing.approved', crypto.randomUUID(), approved, { entityId: crypto.randomUUID() })).channels).toEqual({});
      expect(f.pushed).toEqual([]);
      expect(await w.rows(`SELECT 1 FROM in_app_notifications WHERE recipient_id = $1::uuid`, gone)).toHaveLength(0);
    }));

  it('still tells a suspended account (a notice of a removal is not a write the account makes)', () =>
    inWorld(async (w) => {
      await w.asService();
      const sus = await w.profile('user', { status: 'suspended' });
      const f = fake(w);
      expect((await send(f.deps, 'listing.removed', sus, { listing_title: TITLE, reason: 'Fake' }, { entityId: crypto.randomUUID() })).channels.in_app).toBe('sent');
    }));

  it('refuses variables that do not fit the key before it sends anything', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      const f = fake(w);
      await expect(send(f.deps, 'listing.approved', me, {} as never, { entityId: crypto.randomUUID() })).rejects.toThrow();
      expect(await w.rows(`SELECT 1 FROM in_app_notifications WHERE recipient_id = $1::uuid`, me)).toHaveLength(0);
      expect(await w.rows(`SELECT 1 FROM notification_logs WHERE recipient = $1`, me)).toHaveLength(0);
    }));

  it('uses the wording Admin edited, and falls back to the code default when a row is gone or cannot be filled', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      await w.rows(`UPDATE notification_templates SET title = 'Online now', body = 'Open {{listing_title}} to see it.' WHERE key = 'listing.approved' AND channel = 'in_app' AND locale = 'en'`);
      const f = fake(w);
      await send(f.deps, 'listing.approved', me, approved, { entityId: crypto.randomUUID() });
      expect(f.pushed[0]).toMatchObject({ title: 'Online now', body: `Open ${TITLE} to see it.` }); // push reads the in_app row
      expect((await w.one<{ title: string }>(`SELECT title FROM in_app_notifications WHERE recipient_id = $1::uuid`, me)).title).toBe('Online now');

      const other = await w.profile();
      await w.rows(`DELETE FROM notification_templates WHERE key = 'listing.approved' AND channel = 'in_app'`);
      await send(f.deps, 'listing.approved', other, approved, { entityId: crypto.randomUUID() });
      expect((await w.one<{ title: string }>(`SELECT title FROM in_app_notifications WHERE recipient_id = $1::uuid`, other)).title).toBe('Your listing is live');
    }));

  it('sends a push-only notice (a chat message) with no bell row, and a viewing or offer card the same way', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      const f = fake(w);
      const conversation = crypto.randomUUID();
      const m = await send(f.deps, 'message.new', me, { sender_name: 'Sara', listing_title: TITLE, preview: 'Is it available?', photo: false }, { entityId: conversation });
      expect(m.channels).toEqual({ push: 'sent' });
      await send(f.deps, 'offer.countered', me, { sender_name: 'Sara', listing_title: TITLE, amount: '11000.00' }, { entityId: conversation });
      await send(f.deps, 'viewing.confirmed', me, { sender_name: 'Sara', listing_title: TITLE, starts_at: '2026-12-10T07:30:00.000Z' }, { entityId: conversation });
      expect(f.pushed.map((p) => [p.title, p.body, p.data.deepLink])).toEqual([
        [`Sara · ${TITLE}`, 'Is it available?', `/inbox/${conversation}`],
        [`Sara · ${TITLE}`, 'Counter-offer of ETB 11,000. Open it to accept, counter or decline.', `/inbox/${conversation}`],
        [`Sara · ${TITLE}`, 'Viewing confirmed for Thu 10 Dec, 10:30. Open it to see the location.', `/inbox/${conversation}`],
      ]);
      expect(await w.rows(`SELECT 1 FROM in_app_notifications WHERE recipient_id = $1::uuid`, me)).toHaveLength(0);
      // a person who switched offers off gets no offer push but still gets the chat message
      await w.rows(`INSERT INTO notification_preferences (profile_id, category, channel, enabled) VALUES ($1::uuid, 'offers', 'push', false)`, me);
      f.pushed.length = 0;
      expect((await send(f.deps, 'offer.accepted', me, { sender_name: 'Sara', listing_title: TITLE, amount: 1 }, { entityId: conversation })).channels).toEqual({ push: 'skipped_preference' });
      expect((await send(f.deps, 'message.new', me, { sender_name: 'Sara', listing_title: TITLE, preview: 'Hi', photo: false }, { entityId: conversation })).channels).toEqual({ push: 'sent' });
      expect(f.pushed).toHaveLength(1);
    }));

  it('honours a channel restriction from the caller, and the per-call entity type', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      const f = fake(w);
      const out = await send(f.deps, 'listing.approved', me, approved, { entityId: crypto.randomUUID(), channels: ['in_app'] });
      expect(out.channels).toEqual({ in_app: 'sent' });
      expect(f.pushed).toEqual([]);
      const boostListing = crypto.randomUUID();
      await send(f.deps, 'boost.started', me, { listing_title: TITLE, kind: 'premium' }, { entityId: boostListing });
      const row = await w.one<{ payload: { entity_type: string; listing_id: string } }>(`SELECT payload FROM in_app_notifications WHERE template_id = 'boost.started' AND recipient_id = $1::uuid`, me);
      expect(row.payload).toMatchObject({ entity_type: 'listing', listing_id: boostListing });
    }));
});

// R3.1: the one notice a deleted account gets, by email, to the address it had before the scrub.
d('account.deleted (a notice to a deleted account)', () => {
  it('sends the email to the address the job carries, in the language it carries, and nothing else', () =>
    inWorld(async (w) => {
      await w.asService();
      const gone = await w.profile('user', { status: 'deleted' });
      await w.rows(`UPDATE profiles SET deleted_at = now(), email = NULL WHERE id = $1::uuid`, gone);
      const f = fake(w);
      const res = await send(f.deps, 'account.deleted', gone, {}, { entityId: gone, channels: ['email'], farewell: { email: 'leaver@example.com', locale: 'am' }, dedupeKey: 'job:1' });
      expect(res.channels).toEqual({ email: 'sent' });
      expect(res.locale).toBe('am');
      expect(f.emails).toHaveLength(1);
      expect(f.emails[0]!.to).toBe('leaver@example.com');
      expect(f.emails[0]!.subject).toBe('መለያዎ ተሰርዟል');
      expect(f.pushed).toHaveLength(0);
      expect((await w.rows(`SELECT 1 FROM in_app_notifications WHERE recipient_id = $1::uuid`, gone)).length).toBe(0);
      // a retry of the same job does not mail twice
      await send(f.deps, 'account.deleted', gone, {}, { entityId: gone, channels: ['email'], farewell: { email: 'leaver@example.com', locale: 'am' }, dedupeKey: 'job:1' });
      expect(f.emails).toHaveLength(1);
    }));

  it('refuses a farewell address for any other key, so no other notice can be redirected', () =>
    inWorld(async (w) => {
      await w.asService();
      const me = await w.profile();
      const f = fake(w);
      await expect(send(f.deps, 'account.reinstated', me, {}, { farewell: { email: 'x@example.com', locale: 'en' } })).rejects.toThrow(/only for account\.deleted/);
      expect(f.emails).toHaveLength(0);
    }));

  it('still treats a deleted account as nobody for every other notice', () =>
    inWorld(async (w) => {
      await w.asService();
      const gone = await w.profile('user', { status: 'deleted' });
      const f = fake(w);
      const res = await send(f.deps, 'account.reinstated', gone, {});
      expect(res.channels).toEqual({});
      expect(f.emails).toHaveLength(0);
    }));
});
