/**
 * S5.4: contact reveal and lister analytics against a real database, as the real roles (`authenticated` with the caller's claims, so row
 * security, column grants and the SQL doors are all in play), every test rolled back. Needs `DATABASE_URL` pointed at a database built from
 * the migrations through `20261209100000_v2_contact_analytics`.
 *
 * Proved here: THE PHONE GATE (the number comes only out of `revealPhone`; a guest, staff, the lister, a member with an unverified phone, a
 * suspended member, a blocked pair and a paused listing are each refused with their own code; the number is in no `mobile_listings` row); the
 * log (one row per viewer, listing and channel per day; nobody but the service role can read it; nothing can rewrite it); the daily limit
 * (distinct listings, a repeat is free, a day-old reveal does not count, the setting is read from `system_configuration`); event capture (a
 * member's and a guest's impressions and views, the lister's own ignored, a hidden listing ignored, a forged source ignored, 50 at most; the
 * triggers for favorites, conversations, offers and viewings; the partitions); the hourly rollup (distinct views and reveals, sources,
 * idempotent, a late event of yesterday); the reads (counters for everyone, the trend only on a plan with analytics, the benchmark from five
 * peers up, strangers and staff refused); and "Responds quickly" measured from reply times.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { processStatsRollupCron } from '../../../cron/stats-rollup';
import { processBadgeRefreshCron } from '../../../cron/badge-refresh';
import { getListingAnalytics, listMyListingStats, recordListingEvents } from '../analytics';
import { getContactPreferences, listingContactChannels, revealPhone, setContactPreferences } from '../contact';
import { blockUser, openConversation } from '../conversations';
import { submitOffer } from '../offers';
import { requestViewing } from '../viewings';
import { fakeDeps, scene, service } from './helpers';

const d = describe.skipIf(!hasDatabase);

const PHONE = '+251911223344';

async function refused<T>(w: World, fn: () => Promise<T>): Promise<string> {
  const code = await w.refusal(fn);
  expect(code, 'expected a refusal').not.toBeNull();
  return code!;
}

/** A lister's number, as the service role. */
async function givePhone(w: World, who: string, phone: string | null = PHONE): Promise<void> {
  await w.asService();
  await w.rows(`UPDATE profiles SET phone_number = $2 WHERE id = $1::uuid`, who, phone);
}

async function revealAs(w: World, who: string, listing: string, channel?: 'phone' | 'whatsapp' | 'telegram') {
  const actor = await w.asUser(who);
  return revealPhone(w.tx, actor, { listing_id: listing, channel });
}

async function setLimit(w: World, limit: number): Promise<void> {
  await w.asService();
  await w.rows(`INSERT INTO system_configuration (id, reveal_daily_limit) VALUES (gen_random_uuid()::text, $1::int)`, limit);
}

async function count(w: World, sql: string, ...params: unknown[]): Promise<number> {
  await w.asService();
  return Number((await w.one<{ n: string }>(sql, ...params)).n);
}

const reveals = (w: World, listing: string) => count(w, `SELECT count(*) AS n FROM contact_reveals WHERE listing_id = $1::uuid`, listing);
const events = (w: World, listing: string, kind: string) =>
  count(w, `SELECT count(*) AS n FROM listing_events WHERE listing_id = $1::uuid AND kind = $2::"ListingEventKind"`, listing, kind);

/** A plan with analytics and an active subscription for `user`. */
async function giveAnalyticsPlan(w: World, user: string): Promise<void> {
  await w.asService();
  const plan = await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = 'pro'`);
  await w.rows(`UPDATE plans SET analytics = true WHERE id = $1::uuid`, plan.id);
  await w.rows(
    `INSERT INTO subscriptions (user_id, plan_id, billing_period, status, current_period_start, current_period_end, credits_window_end)
     VALUES ($1::uuid, $2::uuid, 'monthly', 'active', now() - interval '5 days', now() + interval '25 days', now() + interval '25 days')`,
    user, plan.id,
  );
}

/** One raw event as the service role, optionally in the past. */
async function rawEvent(
  w: World,
  listing: string,
  kind: string,
  o: { source?: string; actor?: string | null; session?: string | null; daysAgo?: number } = {},
): Promise<void> {
  await w.asService();
  await w.rows(
    `INSERT INTO listing_events (listing_id, kind, source, actor_id, session_id, at)
     VALUES ($1::uuid, $2::"ListingEventKind", $3::"ListingEventSource", $4::uuid, $5::uuid, now() - make_interval(days => $6::int))`,
    listing, kind, o.source ?? 'organic', o.actor ?? null, o.session ?? null, o.daysAgo ?? 0,
  );
}

const rollup = async (w: World) => {
  await w.asService();
  return processStatsRollupCron(new Date(), { db: w.tx as never });
};

/** A lister's saved contact settings, as the lister, through the door. */
async function chooseChannels(w: World, who: string, channels: Array<'phone' | 'whatsapp' | 'telegram'>, telegram: string | null = null) {
  const actor = await w.asUser(who);
  return setContactPreferences(w.tx, actor, { channels, telegram_username: telegram });
}

// ---------------------------------------------------------------------------------------------------------------------
// contact preferences: which channels a lister offers
// ---------------------------------------------------------------------------------------------------------------------

d('contact preferences', () => {
  it('the default is Call and WhatsApp, and the cached page can read the names (never a value)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      const actor = await w.asUser(s.lister);
      expect(await getContactPreferences(w.tx, actor)).toMatchObject({ channels: ['phone', 'whatsapp'], telegram_username: null });
      await w.asService();
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      expect(await listingContactChannels(w.tx, s.listing)).toEqual(['phone', 'whatsapp']);
    }));

  it('a Telegram-only lister reveals the username and NO number', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await chooseChannels(w, s.lister, ['telegram'], '@Abebe_K1');
      const r = await revealAs(w, s.seeker, s.listing);
      expect(r).toEqual({ phone: null, telegram_username: 'Abebe_K1', channels: ['telegram'], channel: 'telegram', reveals_left: 19 });
      expect(await refused(w, () => revealAs(w, s.seeker, s.listing, 'phone'))).toBe('contact_channel_disabled');
      expect(await refused(w, () => revealAs(w, s.seeker, s.listing, 'whatsapp'))).toBe('contact_channel_disabled');
    }));

  it('every channel on: the number and the username both come back, one reveal, the Telegram tap logged free', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await chooseChannels(w, s.lister, ['telegram', 'phone', 'whatsapp'], 't.me/Abebe_K1');
      const r = await revealAs(w, s.seeker, s.listing);
      expect(r).toMatchObject({ phone: PHONE, telegram_username: 'Abebe_K1', channels: ['phone', 'whatsapp', 'telegram'], reveals_left: 19 });
      const tg = await revealAs(w, s.seeker, s.listing, 'telegram');
      expect(tg.reveals_left).toBe(19);
      expect(await reveals(w, s.listing)).toBe(2);
    }));

  it('chat only: nothing to reveal (lister_phone_unavailable) and the page sees no channels', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await chooseChannels(w, s.lister, []);
      expect(await refused(w, () => revealAs(w, s.seeker, s.listing))).toBe('lister_phone_unavailable');
      await w.asService();
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      expect(await listingContactChannels(w.tx, s.listing)).toEqual([]);
    }));

  it('refuses a Telegram choice with no username, a bad username, an unknown channel, and Call without a verified phone', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      expect(await refused(w, () => chooseChannels(w, s.lister, ['telegram']))).toBe('telegram_username_required');
      expect(await refused(w, () => chooseChannels(w, s.lister, ['telegram'], 'abc'))).toBe('telegram_username_invalid');
      expect(await refused(w, () => chooseChannels(w, s.lister, ['sms' as never]))).toBe('invalid_contact_channel');
      await w.asService();
      const unverified = await w.lister({ phone: false });
      expect(await refused(w, () => chooseChannels(w, unverified, ['phone']))).toBe('phone_not_verified');
      // Telegram alone needs no verified phone
      expect(await chooseChannels(w, unverified, ['telegram'], 'abebe_k')).toMatchObject({ channels: ['telegram'], telegram_username: 'abebe_k' });
    }));

  it('staff cannot set contact preferences', () =>
    inWorld(async (w) => {
      await w.asService();
      const mod = await w.profile('moderator');
      const staff = await w.asUser(mod);
      expect(await refused(w, () => setContactPreferences(w.tx, staff, { channels: [] }))).toBe('forbidden');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the phone gate
// ---------------------------------------------------------------------------------------------------------------------

d('revealPhone', () => {
  it('shows the number, logs it, and a repeat is free', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      const first = await revealAs(w, s.seeker, s.listing);
      expect(first).toEqual({ phone: PHONE, telegram_username: null, channels: ['phone', 'whatsapp'], channel: 'phone', reveals_left: 19 });
      expect(await reveals(w, s.listing)).toBe(1);
      expect(await events(w, s.listing, 'reveal')).toBe(1);

      const again = await revealAs(w, s.seeker, s.listing);
      expect(again).toEqual({ phone: PHONE, telegram_username: null, channels: ['phone', 'whatsapp'], channel: 'phone', reveals_left: 19 });
      expect(await reveals(w, s.listing)).toBe(1);

      // the lister of the listing is the logged `lister_id`, the viewer is the seeker
      await w.asService();
      expect(await w.one(`SELECT viewer_id, lister_id, channel::text AS channel FROM contact_reveals WHERE listing_id = $1::uuid`, s.listing)).toEqual({
        viewer_id: s.seeker, lister_id: s.lister, channel: 'phone',
      });
    }));

  it('the WhatsApp tap after the Call tap is logged as its own channel and costs no second reveal', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await revealAs(w, s.seeker, s.listing, 'phone');
      const wa = await revealAs(w, s.seeker, s.listing, 'whatsapp');
      expect(wa).toMatchObject({ phone: PHONE, channel: 'whatsapp', reveals_left: 19 });
      expect(await reveals(w, s.listing)).toBe(2);
      await revealAs(w, s.seeker, s.listing, 'whatsapp');
      expect(await reveals(w, s.listing)).toBe(2);
    }));

  it('refuses each way in its own code', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);

      // the lister of the listing (the matrix: seeker cells are "not the lister")
      expect(await refused(w, () => revealAs(w, s.lister, s.listing))).toBe('forbidden');
      // staff cannot reveal
      await w.asService();
      const mod = await w.profile('moderator');
      expect(await refused(w, () => revealAs(w, mod, s.listing))).toBe('forbidden');
      // an unknown listing
      expect(await refused(w, () => revealAs(w, s.seeker, '00000000-0000-4000-8000-000000000000'))).toBe('listing_not_found');
      // an unverified phone
      await w.asService();
      const unverified = await w.lister({ phone: false });
      expect(await refused(w, () => revealAs(w, unverified, s.listing))).toBe('phone_not_verified');
      // an unverified phone AND an unverified email is still refused (the same code)
      await w.asService();
      await w.rows(
        `INSERT INTO ba_user (id, name, email, "emailVerified", "updatedAt") VALUES ($1::uuid, 'T', $2, false, now())`,
        unverified, `${unverified}@example.test`,
      );
      expect(await refused(w, () => revealAs(w, unverified, s.listing))).toBe('phone_not_verified');
      // a verified EMAIL is enough without a phone (a seeker abroad); the log and the daily limit still apply
      await w.rows(`UPDATE ba_user SET "emailVerified" = true WHERE id = $1::uuid`, unverified);
      const shown = await revealAs(w, unverified, s.listing);
      expect(shown.phone).toBe(PHONE);
      expect(await reveals(w, s.listing)).toBe(1);
      // a suspended member (a write key)
      await w.asService();
      const suspended = await w.lister({ status: 'suspended' });
      expect(await refused(w, () => revealAs(w, suspended, s.listing))).toBe('account_suspended');
      // a lister with no number on file
      await givePhone(w, s.lister, null);
      expect(await refused(w, () => revealAs(w, s.seeker, s.listing))).toBe('lister_phone_unavailable');
      expect(await reveals(w, s.listing)).toBe(1); // only the email-verified member's reveal above
    }));

  it('a paused listing is not found, and a block (either way) answers listing_unavailable without naming itself', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await w.asService();
      const paused = await w.listing(s.lister, { status: 'paused', photos: 1 });
      expect(await refused(w, () => revealAs(w, s.seeker, paused))).toBe('listing_not_found'); // not discoverable: the lister lookup finds nothing, as for every other door

      // the lister blocks the seeker: the seeker is told the listing is unavailable, nothing more
      const { conversation_id } = await (async () => {
        const actor = await w.asUser(s.seeker);
        return openConversation(w.tx, actor, { listing_id: s.listing }, fakeDeps());
      })();
      expect(conversation_id).toBeTruthy();
      const lister = await w.asUser(s.lister);
      await blockUser(w.tx, lister, { user_id: s.seeker });
      expect(await refused(w, () => revealAs(w, s.seeker, s.listing))).toBe('listing_unavailable');
      // and someone who is not blocked still gets the number
      expect((await revealAs(w, s.other, s.listing)).phone).toBe(PHONE);
    }));

  it('the limit counts DIFFERENT listings in 24 hours: a repeat is free, a day-old reveal does not count', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await setLimit(w, 2);
      await w.asService();
      const second = await w.listing(s.lister, { status: 'active', photos: 1 });
      const third = await w.listing(s.lister, { status: 'active', photos: 1 });

      expect((await revealAs(w, s.seeker, s.listing)).reveals_left).toBe(1);
      expect((await revealAs(w, s.seeker, second)).reveals_left).toBe(0);
      expect(await refused(w, () => revealAs(w, s.seeker, third))).toBe('reveal_limit_reached');
      // a listing already shown today is not a new reveal
      expect((await revealAs(w, s.seeker, s.listing)).reveals_left).toBe(0);
      // somebody else has their own allowance
      expect((await revealAs(w, s.other, third)).reveals_left).toBe(1);

    }));

  it('a reveal older than 24 hours does not count against the limit', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await setLimit(w, 2);
      await w.asService();
      const a = await w.listing(s.lister, { status: 'active', photos: 1 });
      const b = await w.listing(s.lister, { status: 'active', photos: 1 });
      // two reveals a day and an hour old (the log cannot be rewritten, so they are inserted as history)
      for (const old of [a, b]) {
        await w.rows(`INSERT INTO contact_reveals (listing_id, viewer_id, lister_id, channel, at) VALUES ($1::uuid, $2::uuid, $3::uuid, 'phone', now() - interval '25 hours')`, old, s.seeker, s.lister);
      }
      expect((await revealAs(w, s.seeker, s.listing)).reveals_left).toBe(1);
      expect((await revealAs(w, s.seeker, a)).reveals_left).toBe(0); // 'a' again: its old row is outside the day, so it is a new reveal
      expect(await refused(w, () => revealAs(w, s.seeker, b))).toBe('reveal_limit_reached');
    }));

  it('the limit is the setting, 20 by default', () =>
    inWorld(async (w) => {
      await w.asService();
      expect((await w.one<{ n: string }>(`SELECT public._cfg('reveal_daily_limit')::text AS n`)).n).toBe('20');
      await setLimit(w, 7);
      expect((await w.one<{ n: string }>(`SELECT public._cfg('reveal_daily_limit')::text AS n`)).n).toBe('7');
      expect(await w.refusal(() => w.rows(`INSERT INTO system_configuration (id, reveal_daily_limit) VALUES (gen_random_uuid()::text, 0)`))).toContain('ck_sysconfig_reveal_daily_limit');
    }));

  it('the log is closed: no application role reads or rewrites it, and the lister sees counts only', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await revealAs(w, s.seeker, s.listing);
      // as the lister (authenticated): no grant on the table at all
      await w.asUser(s.lister);
      expect(await w.refusal(() => w.rows(`SELECT * FROM contact_reveals`))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`SELECT * FROM listing_events`))).toContain('permission denied');
      // even the service role cannot rewrite history
      await w.asService();
      expect(await w.refusal(() => w.rows(`UPDATE contact_reveals SET channel = 'whatsapp'`))).toContain('contact_reveals_immutable');
      expect(await w.refusal(() => w.rows(`UPDATE listing_events SET kind = 'view'`))).toContain('listing_events_append_only');
      expect(await w.refusal(() => w.rows(`DELETE FROM listing_events`))).toContain('listing_events_append_only');
      expect(await w.refusal(() => w.rows(`TRUNCATE listing_events`))).toContain('listing_events_append_only');
    }));

  it('THE NUMBER IS IN NO PUBLIC READ: mobile_listings.owner_phone is NULL for every listing, cheap or not', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await givePhone(w, s.lister);
      await w.asService();
      const cheap = await w.listing(s.lister, { status: 'active', price: 5_000, photos: 1 });
      for (const role of ['authenticated', 'anon']) {
        await w.tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        const rows = await w.rows<{ id: string; owner_phone: string | null }>(`SELECT id, owner_phone FROM mobile_listings WHERE id = ANY($1::uuid[])`, [s.listing, cheap]);
        expect(rows).toHaveLength(2);
        expect(rows.every((r) => r.owner_phone === null), role).toBe(true);
      }
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// event capture
// ---------------------------------------------------------------------------------------------------------------------

d('event capture', () => {
  it('a member reports impressions and views; the lister\'s own, a hidden listing, a forged source and a bad kind are ignored', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const paused = await w.listing(s.lister, { status: 'paused', photos: 1 });
      const session = '11111111-1111-4111-8111-111111111111';

      await w.asUser(s.seeker);
      const out = await recordListingEvents(w.tx, [
        { listing_id: s.listing, kind: 'impression', session_id: session },
        { listing_id: s.listing, kind: 'view', session_id: session },
        { listing_id: s.listing, kind: 'impression', source: 'premium', session_id: session }, // no live Premium boost: organic
        { listing_id: paused, kind: 'view' },
        { listing_id: 'not-a-uuid', kind: 'view' } as never,
        { listing_id: s.listing, kind: 'reveal' } as never, // only the server writes a reveal
      ]);
      expect(out.recorded).toBe(3);

      await w.asUser(s.lister);
      expect((await recordListingEvents(w.tx, [{ listing_id: s.listing, kind: 'view' }])).recorded).toBe(0);

      await w.asService();
      const rows = await w.rows<{ kind: string; source: string; actor_id: string | null; session_id: string | null }>(
        `SELECT kind::text AS kind, source::text AS source, actor_id, session_id FROM listing_events WHERE listing_id = $1::uuid ORDER BY kind, source`, s.listing);
      expect(rows).toEqual([
        { kind: 'impression', source: 'organic', actor_id: s.seeker, session_id: session },
        { kind: 'impression', source: 'organic', actor_id: s.seeker, session_id: session },
        { kind: 'view', source: 'organic', actor_id: s.seeker, session_id: session },
      ]);
    }));

  it('a guest\'s impressions and views count too (the anon role may call the intake and nothing else)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      const events = JSON.stringify([{ listing_id: s.listing, kind: 'impression' }, { listing_id: s.listing, kind: 'view' }]);
      expect((await w.one<{ n: number }>(`SELECT public._record_listing_events($1::jsonb) AS n`, events)).n).toBe(2);
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._reveal_phone($1::uuid)`, s.listing))).toContain('permission denied');
      await w.asService();
      expect(await count(w, `SELECT count(*) AS n FROM listing_events WHERE listing_id = $1::uuid AND actor_id IS NULL`, s.listing)).toBe(2);
    }));

  it('at most 50 events a call, and an empty or malformed batch is refused', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asUser(s.seeker);
      const one = { listing_id: s.listing, kind: 'impression' as const };
      expect((await recordListingEvents(w.tx, Array.from({ length: 50 }, () => one))).recorded).toBe(50);
      expect(await refused(w, () => recordListingEvents(w.tx, Array.from({ length: 51 }, () => one)))).toBe('too_many_events');
      expect(await refused(w, () => recordListingEvents(w.tx, []))).toBe('invalid_input');
      expect(await w.refusal(() => w.rows(`SELECT public._record_listing_events('{"a":1}'::jsonb)`))).toContain('invalid_input');
    }));

  it('the server writes the rest: a favorite, a conversation, an offer and a viewing request each leave one event', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      await w.rows(`INSERT INTO user_favorites (profile_id, listing_id) VALUES ($1::uuid, $2::uuid)`, s.seeker, s.listing);
      expect(await events(w, s.listing, 'favorite')).toBe(1);

      let seeker = await w.asUser(s.seeker);
      await openConversation(w.tx, seeker, { listing_id: s.listing }, fakeDeps());
      expect(await events(w, s.listing, 'conversation')).toBe(1);

      seeker = await w.asUser(s.seeker); // `events` left the world as the service role
      await submitOffer(w.tx, seeker, { listing_id: s.listing, amount: 90_000, move_in_date: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), lease_term_months: 12 }, fakeDeps());
      expect(await events(w, s.listing, 'offer')).toBe(1);

      seeker = await w.asUser(s.seeker);
      const start = new Date(Math.floor((Date.now() + 24 * 3_600_000) / 1000) * 1000);
      await requestViewing(w.tx, seeker, { listing_id: s.listing, slots: [{ starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 1_800_000).toISOString() }] }, fakeDeps());
      expect(await events(w, s.listing, 'viewing')).toBe(1);

      await w.asService();
      const actors = await w.rows<{ actor_id: string }>(`SELECT DISTINCT actor_id FROM listing_events WHERE listing_id = $1::uuid`, s.listing);
      expect(actors).toEqual([{ actor_id: s.seeker }]);
    }));

  it('a failing event write never blocks the thing it describes', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      // an event that cannot be stored (no listing) is swallowed with a warning instead of raising into the write it belongs to
      await w.rows(`SELECT public._log_listing_event(NULL::uuid, 'view')::text`);
      expect(await count(w, `SELECT count(*) AS n FROM listing_events WHERE listing_id IS NULL`)).toBe(0);
      // and the trigger path works the same way: the favorite lands
      await w.rows(`INSERT INTO user_favorites (profile_id, listing_id) VALUES ($1::uuid, $2::uuid)`, s.seeker, s.listing);
      expect(await count(w, `SELECT count(*) AS n FROM user_favorites WHERE listing_id = $1::uuid`, s.listing)).toBe(1);
    }));
});

d('the event log partitions', () => {
  it('this month and the next are partitions, a second ensure makes none, and a far-future event lands in the default one', () =>
    inWorld(async (w) => {
      await w.asService();
      const names = (await w.rows<{ n: string }>(`SELECT c.relname AS n FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'public.listing_events'::regclass`)).map((r) => r.n);
      const now = new Date();
      const tag = (d: Date) => `listing_events_y${d.getUTCFullYear()}m${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      expect(names).toContain(tag(now));
      expect(names).toContain(tag(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))));
      expect(names).toContain('listing_events_default');
      expect((await w.one<{ n: number }>(`SELECT public._ensure_listing_event_partitions(2) AS n`)).n).toBe(0);

      const s = await scene(w);
      await w.rows(`INSERT INTO listing_events (listing_id, kind, at) VALUES ($1::uuid, 'view', '2040-01-15T00:00:00Z')`, s.listing);
      const home = await w.one<{ t: string }>(`SELECT tableoid::regclass::text AS t FROM listing_events WHERE listing_id = $1::uuid`, s.listing);
      expect(home.t).toBe('listing_events_default');
      // and a normal event lands in this month's
      await rawEvent(w, s.listing, 'impression');
      const cur = await w.one<{ t: string }>(`SELECT tableoid::regclass::text AS t FROM listing_events WHERE listing_id = $1::uuid AND kind = 'impression'`, s.listing);
      expect(cur.t).toBe(tag(now));
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the hourly rollup
// ---------------------------------------------------------------------------------------------------------------------

d('stats-rollup', () => {
  it('folds events into the day: raw impressions, one view per person or browser, one reveal per person, sources apart; idempotent', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const sessionA = '22222222-2222-4222-8222-222222222222';
      const sessionB = '33333333-3333-4333-8333-333333333333';
      for (let i = 0; i < 3; i++) await rawEvent(w, s.listing, 'impression');
      await rawEvent(w, s.listing, 'impression', { source: 'premium' });
      await rawEvent(w, s.listing, 'view', { session: sessionA });
      await rawEvent(w, s.listing, 'view', { session: sessionA }); // the same browser again: one view
      await rawEvent(w, s.listing, 'view', { session: sessionB });
      await rawEvent(w, s.listing, 'view', { actor: s.seeker }); // a member counts once whatever the browser
      await rawEvent(w, s.listing, 'view', { actor: s.seeker });
      await rawEvent(w, s.listing, 'reveal', { actor: s.seeker }); // phone then WhatsApp: one person
      await rawEvent(w, s.listing, 'reveal', { actor: s.seeker });
      await rawEvent(w, s.listing, 'favorite', { actor: s.seeker });
      await rawEvent(w, s.listing, 'conversation', { actor: s.seeker });

      const first = await rollup(w);
      expect(first.rows_written).toBe(2); // organic + premium
      expect(first.days_covered).toBeGreaterThanOrEqual(2);
      const rows = await w.rows<Record<string, number | string>>(
        `SELECT source::text AS source, impressions, views, favorites, reveals, conversations, offers, viewings FROM listing_daily_stats WHERE listing_id = $1::uuid ORDER BY source`, s.listing);
      expect(rows).toEqual([
        { source: 'organic', impressions: 3, views: 3, favorites: 1, reveals: 1, conversations: 1, offers: 0, viewings: 0 },
        { source: 'premium', impressions: 1, views: 0, favorites: 0, reveals: 0, conversations: 0, offers: 0, viewings: 0 },
      ]);

      // again: the same numbers, not doubled
      await rollup(w);
      expect(await count(w, `SELECT sum(impressions + views + favorites + reveals + conversations) AS n FROM listing_daily_stats WHERE listing_id = $1::uuid`, s.listing)).toBe(10);
    }));

  it('yesterday is recomputed too (a late event), a day older than the window is left alone, and the day is an Addis Ababa day', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await rawEvent(w, s.listing, 'view', { session: '44444444-4444-4444-8444-444444444444', daysAgo: 1 });
      await rawEvent(w, s.listing, 'view', { session: '55555555-5555-4555-8555-555555555555', daysAgo: 5 });
      await rollup(w);
      const days = await w.rows<{ day: string; views: number }>(`SELECT day::text AS day, views FROM listing_daily_stats WHERE listing_id = $1::uuid ORDER BY day`, s.listing);
      expect(days).toHaveLength(1);
      const expected = (await w.one<{ d: string }>(`SELECT ((now() - interval '1 day') AT TIME ZONE 'Africa/Addis_Ababa')::date::text AS d`)).d;
      expect(days[0]).toEqual({ day: expected, views: 1 });
      // the explicit window reaches back further
      await w.rows(`SELECT * FROM public._stats_rollup(7)`);
      expect(await count(w, `SELECT count(*) AS n FROM listing_daily_stats WHERE listing_id = $1::uuid`, s.listing)).toBe(2);
    }));

  it('an event for a listing that no longer exists writes no row, and the rollup says how many days it covered', () =>
    inWorld(async (w) => {
      await w.asService();
      await w.rows(`INSERT INTO listing_events (listing_id, kind) VALUES (gen_random_uuid(), 'view')`);
      const out = await rollup(w);
      expect(out).toMatchObject({ rows_written: 0 });
      expect(out.days_covered).toBeGreaterThanOrEqual(2);
      expect(typeof out.timestamp).toBe('string');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the reads
// ---------------------------------------------------------------------------------------------------------------------

d('lister analytics', () => {
  it('counters for everyone: all time, 7 and 30 days; each lister sees only their own listings', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await rawEvent(w, s.listing, 'impression');
      await rawEvent(w, s.listing, 'impression', { daysAgo: 1 });
      await rawEvent(w, s.listing, 'view', { actor: s.seeker });
      await rawEvent(w, s.listing, 'reveal', { actor: s.seeker });
      await w.rows(`SELECT * FROM public._stats_rollup(3)`);
      // a day older than the 7-day window, put into the table directly
      await w.rows(`INSERT INTO listing_daily_stats (listing_id, day, impressions) VALUES ($1::uuid, (now() AT TIME ZONE 'Africa/Addis_Ababa')::date - 20, 10)`, s.listing);

      const lister = await w.asUser(s.lister);
      const mine = await listMyListingStats(w.tx, lister);
      expect(mine.plan_analytics).toBe(false);
      expect(mine.items).toHaveLength(1);
      expect(mine.items[0]).toMatchObject({
        listing_id: s.listing,
        lifetime: { impressions: 12, views: 1, reveals: 1, favorites: 0, conversations: 0, offers: 0, viewings: 0 },
        d7: { impressions: 2, views: 1, reveals: 1 },
        d30: { impressions: 12, views: 1, reveals: 1 },
      });

      const seeker = await w.asUser(s.seeker);
      expect((await listMyListingStats(w.tx, seeker)).items).toEqual([]);
      await w.asService();
      const mod = await w.asUser(await w.profile('moderator'));
      expect(await refused(w, () => listMyListingStats(w.tx, mod))).toBe('forbidden');
    }));

  it('the trend, sources and benchmark come only with a plan that has analytics', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await rawEvent(w, s.listing, 'view', { session: '66666666-6666-4666-8666-666666666666' });
      await rawEvent(w, s.listing, 'impression', { source: 'featured' });
      await w.rows(`SELECT * FROM public._stats_rollup(2)`);

      const lister = await w.asUser(s.lister);
      const free = await getListingAnalytics(w.tx, lister, { listing_id: s.listing });
      expect(free).toMatchObject({ listing_id: s.listing, plan_analytics: false, trend: null });
      expect(free.totals.d30).toMatchObject({ impressions: 1, views: 1 });
      // the SQL function refuses on its own too
      expect(await w.refusal(() => w.rows(`SELECT public._listing_analytics($1::uuid, 30)`, s.listing))).toContain('analytics_not_in_plan');

      await giveAnalyticsPlan(w, s.lister);
      const actor = await w.asUser(s.lister);
      const pro = await getListingAnalytics(w.tx, actor, { listing_id: s.listing, days: 30 });
      expect(pro.plan_analytics).toBe(true);
      expect(pro.trend!.days).toBe(30);
      expect(pro.trend!.series).toHaveLength(30);
      const today = pro.trend!.series[29]!;
      expect(today).toMatchObject({ impressions: 1, views: 1 });
      expect(pro.trend!.series.slice(0, 29).every((p) => p.impressions === 0 && p.views === 0)).toBe(true);
      expect(pro.trend!.series.map((p) => p.day)).toEqual([...pro.trend!.series.map((p) => p.day)].sort());
      expect(pro.trend!.sources).toEqual([
        { source: 'organic', impressions: 0, views: 1 },
        { source: 'premium', impressions: 0, views: 0 },
        { source: 'featured', impressions: 1, views: 0 },
      ]);
      expect(pro.trend!.benchmark).toBeNull(); // no peers

      const ninety = await getListingAnalytics(w.tx, actor, { listing_id: s.listing, days: 90 });
      expect(ninety.trend!.series).toHaveLength(90);
      expect(await refused(w, () => getListingAnalytics(w.tx, actor, { listing_id: s.listing, days: 45 }))).toBe('invalid_input');
    }));

  it('a past-due subscription still has analytics (its grace week); a lapsed or cancelled one does not', () =>
    inWorld(async (w) => {
      await w.asService();
      const plan = await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = 'pro'`);
      await w.rows(`UPDATE plans SET analytics = true WHERE id = $1::uuid`, plan.id);
      for (const [status, expected] of [['active', true], ['past_due', true], ['lapsed', false], ['cancelled', false]] as const) {
        const user = await w.lister();
        await w.rows(
          `INSERT INTO subscriptions (user_id, plan_id, billing_period, status, current_period_start, current_period_end, credits_window_end)
           VALUES ($1::uuid, $2::uuid, 'monthly', $3::"SubscriptionStatus", now() - interval '5 days', now() + interval '25 days', now() + interval '25 days')`,
          user, plan.id, status,
        );
        expect((await w.one<{ ok: boolean }>(`SELECT public._has_analytics_plan($1::uuid) AS ok`, user)).ok, status).toBe(expected);
      }
      // and a plan without the feature does not give it
      await w.rows(`UPDATE plans SET analytics = false WHERE id = $1::uuid`, plan.id);
      const other = await w.lister();
      await w.rows(
        `INSERT INTO subscriptions (user_id, plan_id, billing_period, status, current_period_start, current_period_end, credits_window_end)
         VALUES ($1::uuid, $2::uuid, 'monthly', 'active', now(), now() + interval '30 days', now() + interval '30 days')`, other, plan.id);
      expect((await w.one<{ ok: boolean }>(`SELECT public._has_analytics_plan($1::uuid) AS ok`, other)).ok).toBe(false);
    }));

  it('the benchmark appears from five similar listings, as medians, and never includes the listing itself', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await giveAnalyticsPlan(w, s.lister);
      await w.asService();
      const peers: string[] = [];
      for (let i = 0; i < 4; i++) peers.push(await w.listing(await w.lister(), { status: 'active', photos: 1 }));
      await rawEvent(w, s.listing, 'view', { session: '77777777-7777-4777-8777-777777777777' });
      await w.rows(`SELECT * FROM public._stats_rollup(2)`);
      let actor = await w.asUser(s.lister);
      expect((await getListingAnalytics(w.tx, actor, { listing_id: s.listing })).trend!.benchmark).toBeNull(); // four peers

      await w.asService();
      peers.push(await w.listing(await w.lister(), { status: 'active', photos: 1 }));
      // peers' views: 0, 0, 2, 4, 6 -> median 2; one of them is a different purpose and must not count
      const views = [0, 0, 2, 4, 6];
      for (const [i, p] of peers.entries()) {
        for (let k = 0; k < views[i]!; k++) await rawEvent(w, p, 'view', { session: crypto.randomUUID() });
      }
      await w.rows(`SELECT * FROM public._stats_rollup(2)`);
      actor = await w.asUser(s.lister);
      const bench = (await getListingAnalytics(w.tx, actor, { listing_id: s.listing })).trend!.benchmark!;
      expect(bench.sample).toBe(5);
      expect(bench.median.views).toBe(2);
      expect(bench.mine.views).toBe(1);

      // a sale listing is not "similar" to a rental
      await w.asService();
      await w.listing(await w.lister(), { status: 'active', purpose: 'sale', photos: 1 });
      actor = await w.asUser(s.lister);
      expect((await getListingAnalytics(w.tx, actor, { listing_id: s.listing })).trend!.benchmark!.sample).toBe(5);
    }));

  it('somebody else\'s listing is refused by the matrix; an unknown one is not found; staff cannot read', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const seeker = await w.asUser(s.seeker);
      expect(await refused(w, () => getListingAnalytics(w.tx, seeker, { listing_id: s.listing }))).toBe('forbidden');
      expect(await refused(w, () => getListingAnalytics(w.tx, seeker, { listing_id: '00000000-0000-4000-8000-000000000000' }))).toBe('listing_not_found');
      await w.asService();
      const mod = await w.asUser(await w.profile('moderator'));
      expect(await refused(w, () => getListingAnalytics(w.tx, mod, { listing_id: s.listing }))).toBe('forbidden');
      // a suspended lister keeps the read (a read key)
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, s.lister);
      const suspended = await w.asUser(s.lister);
      expect((await getListingAnalytics(w.tx, suspended, { listing_id: s.listing })).listing_id).toBe(s.listing);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// "Responds quickly"
// ---------------------------------------------------------------------------------------------------------------------

/** A thread where the seeker wrote `askedMinutesAgo` ago and the lister answered `replyAfterMinutes` later (or never). */
async function thread(w: World, listing: string, lister: string, askedMinutesAgo: number, replyAfterMinutes: number | null): Promise<void> {
  await w.asService();
  const seeker = await w.lister();
  const c = await w.one<{ id: string }>(`INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id`, listing, seeker, lister);
  await w.rows(`INSERT INTO messages (conversation_id, sender_id, kind, body, created_at) VALUES ($1::uuid, $2::uuid, 'text', 'Is it available?', now() - make_interval(mins => $3::int))`, c.id, seeker, askedMinutesAgo);
  if (replyAfterMinutes !== null) {
    await w.rows(`INSERT INTO messages (conversation_id, sender_id, kind, body, created_at) VALUES ($1::uuid, $2::uuid, 'text', 'Yes', now() - make_interval(mins => $3::int))`, c.id, lister, askedMinutesAgo - replyAfterMinutes);
  }
}

const stats = async (w: World, profile: string) => {
  await w.asService();
  await w.rows(`SELECT public._refresh_profile_activity_stats()`);
  return w.one<{ responds_quickly: boolean; threads_30d: number; median_first_reply_minutes: number | null }>(
    `SELECT responds_quickly, threads_30d, median_first_reply_minutes FROM profile_activity_stats WHERE profile_id = $1::uuid`, profile);
};

d('responds quickly (badge-refresh)', () => {
  it('five threads answered within the hour earn the badge, with the median of the replies', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      for (const m of [10, 20, 30, 40, 50]) await thread(w, s.listing, s.lister, 600, m);
      expect(await stats(w, s.lister)).toEqual({ responds_quickly: true, threads_30d: 5, median_first_reply_minutes: 30 });
      // and it is the profile_badges view that shows it
      await w.asService();
      expect((await w.one<{ b: string[] }>(`SELECT status_badges AS b FROM profile_badges WHERE profile_id = $1::uuid`, s.lister)).b).toContain('responds_quickly');
    }));

  it('too few threads, slow replies or ignored threads do not', () =>
    inWorld(async (w) => {
      const a = await scene(w);
      // four fast threads: below the minimum of five
      for (const m of [5, 5, 5, 5]) await thread(w, a.listing, a.lister, 600, m);
      expect(await stats(w, a.lister)).toMatchObject({ responds_quickly: false, threads_30d: 4 });

      // five threads answered after five hours: the median is above the four-hour threshold
      const b = await scene(w);
      for (let i = 0; i < 5; i++) await thread(w, b.listing, b.lister, 2000, 300);
      expect(await stats(w, b.lister)).toMatchObject({ responds_quickly: false, threads_30d: 5, median_first_reply_minutes: 300 });

      // five fast threads, then six that were ignored for a day: the ignored ones count at the time they have waited
      const c = await scene(w);
      for (let i = 0; i < 5; i++) await thread(w, c.listing, c.lister, 600, 10);
      for (let i = 0; i < 6; i++) await thread(w, c.listing, c.lister, 1440, null);
      const out = await stats(w, c.lister);
      expect(out).toMatchObject({ responds_quickly: false, threads_30d: 11 });
      expect(out.median_first_reply_minutes).toBe(1440);
    }));

  it('a thread still inside the threshold, one older than 30 days and one the seeker never wrote in are not counted', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await thread(w, s.listing, s.lister, 60, null); // asked an hour ago: the lister still has hours to answer
      await thread(w, s.listing, s.lister, 31 * 1440, 10); // a month ago
      await w.asService();
      const seeker = await w.lister();
      await w.rows(`INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid)`, s.listing, seeker, s.lister);
      expect(await stats(w, s.lister)).toEqual({ responds_quickly: false, threads_30d: 0, median_first_reply_minutes: null });
    }));

  it('the cron reports how many carry the badge', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      for (const m of [5, 5, 5, 5, 5]) await thread(w, s.listing, s.lister, 600, m);
      await w.asService();
      const out = await processBadgeRefreshCron(new Date(), w.tx as never);
      expect(out.respondsQuickly).toBeGreaterThanOrEqual(1);
      expect(out.rowsRefreshed).toBeGreaterThanOrEqual(1);
    }));
});

// keep `service` referenced for helpers shared with sibling suites
void service;
