/**
 * S4.5: boosts against a real database, as the real roles (`authenticated` with the caller's claims, so row security, column grants,
 * the status guard and the SQL doors are all in play), every test rolled back. Needs `DATABASE_URL` pointed at a database built from
 * the migrations through `20261204100000_v2_listing_boosts`.
 *
 * Proved here: a boost is applied only to a live listing that can take it, with the stock the lister holds (FIFO, credits first, by
 * duration when asked); Premium and Featured allow one live boost each per listing; a Refresh moves `ranked_at` and never
 * `published_at`, once per 24 hours; a Featured boost in a full city is queued with the date the plan promised, and moves forward when
 * room opens; a cancellation gives back whole days from 3 up and nothing below; a listing that leaves the marketplace cancels its
 * boosts and tells the lister; the cron ends, starts and warns exactly once; Finance's confirmation applies a boost that names a listing;
 * nobody but a door can write a boost; `premium` / `featured` reach `mobile_listings.listing_badges` through the one "live" view.
 * The guard graph is asserted with `assertTransitionGuarded` at the bottom.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { assertTransitionGuarded, closeRolledBackTx, hasDatabase as hasDb, id as idOf, keep, openRolledBackTx, type Tx } from '../../../__tests__/db-harness';
import { codeOf, hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { applyBoost, cancelBoost, getBoostPlan, listMyBoostedListingIds, openBoostOrder, refreshListingQuality, runBoostTick, scheduleFeatured } from '../boosts';
import { confirmPayment } from '../orders';

// dec-8 M6: every seeded flag row is off, and these tests are about what happens behind the billing gate (`flag-gate.db.test.ts` is the
// one that proves the gate). The evaluator is the only thing replaced; the permission checks and the database are real.
vi.mock('../../admin/flags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../admin/flags')>()),
  isEnabled: async () => true,
}));

const d = describe.skipIf(!hasDatabase);
const DAY = 86_400_000;

type Kind = 'boost_premium' | 'boost_featured' | 'refresh';

async function setCfg(w: World, cols: Record<string, number | boolean>): Promise<void> {
  await w.asService();
  const names = Object.keys(cols);
  await w.rows(
    `INSERT INTO system_configuration (id, ${names.join(', ')}, created_at)
     VALUES (gen_random_uuid()::text, ${names.map((_, i) => `$${i + 1}`).join(', ')}, clock_timestamp())`,
    ...Object.values(cols),
  );
}

/** One unit of boost stock for `user`, inserted as the service role (an order, a grant and a credit are the real writers). */
async function stock(
  w: World,
  user: string,
  kind: Kind,
  o: { days?: number | null; source?: 'order' | 'grant' | 'credit'; createdAt?: string } = {},
): Promise<string> {
  await w.asService();
  const days = kind === 'refresh' ? null : (o.days ?? 7);
  const r = await w.one<{ id: string }>(
    `INSERT INTO entitlements (user_id, kind, duration_days, source, created_at)
     VALUES ($1::uuid, $2::"EntitlementKind", $3, $4::"EntitlementSource", coalesce($5::timestamptz, clock_timestamp())) RETURNING id`,
    user, kind, days, o.source ?? 'order', o.createdAt ?? null,
  );
  return r.id;
}

/** A live listing. Fixtures are built as the service role, so it switches back first (a test usually leaves the world as a user). */
async function live(w: World, owner: string, o: Parameters<World['listing']>[1] = {}): Promise<string> {
  await w.asService();
  return w.listing(owner, { status: 'active', photos: 3, ...o });
}

async function boosts(w: World, listingId: string) {
  await w.asService();
  return w.rows<{ id: string; kind: string; status: string; starts_at: Date; ends_at: Date | null; duration_days: number | null; city_id: string | null; credit: string | null }>(
    `SELECT id, kind::text, status::text, starts_at, ends_at, duration_days, city_id, credit_entitlement_id::text AS credit
       FROM listing_boosts WHERE listing_id = $1::uuid ORDER BY created_at, id`, listingId);
}

async function setWindow(w: World, boostId: string, startsOffsetDays: number, endsOffsetDays: number): Promise<void> {
  await w.asService();
  await w.rows(
    `UPDATE listing_boosts SET starts_at = now() + make_interval(secs => $2), ends_at = now() + make_interval(secs => $3) WHERE id = $1::uuid`,
    boostId, startsOffsetDays * 86400, endsOffsetDays * 86400,
  );
}

async function jobs(w: World, key: string): Promise<Array<{ recipient_id: string; entity_id: string; vars: Record<string, unknown> }>> {
  await w.asService();
  return (await w.rows<{ payload: Record<string, unknown> }>(`SELECT payload FROM job_outbox WHERE kind = 'notification.send' AND payload->>'key' = $1 ORDER BY id`, key)).map(
    (r) => r.payload as { recipient_id: string; entity_id: string; vars: Record<string, unknown> },
  );
}

const hoursBetween = (a: Date, b: Date) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 3_600_000);

d('listings with a boost to manage (dec-23 ACC-06)', () => {
  it('lists the caller’s own listings with a running or queued Premium or Featured boost, and no others', () =>
    inWorld(async (w) => {
      const [owner, other] = [await w.lister(), await w.lister()];
      const [boosted, plain, cancelled] = [await live(w, owner), await live(w, owner), await live(w, owner)];
      const theirs = await live(w, other);
      await stock(w, owner, 'boost_premium');
      await stock(w, owner, 'boost_premium');
      await stock(w, owner, 'refresh');
      await stock(w, other, 'boost_premium');
      await applyBoost(w.tx, await w.asUser(other), { listing_id: theirs, kind: 'premium' });
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: boosted, kind: 'premium' });
      await applyBoost(w.tx, actor, { listing_id: plain, kind: 'refresh' }); // a Refresh is over at once: nothing to manage
      const gone = await applyBoost(w.tx, actor, { listing_id: cancelled, kind: 'premium' });
      await cancelBoost(w.tx, actor, { boost_id: gone.boost_id });
      expect(await listMyBoostedListingIds(w.tx, actor)).toEqual([boosted]);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------------------------------------------------

d('applying a boost', () => {
  it('Premium: spends one unit, runs for the entitlement’s days from now, and is the listing’s live boost', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await live(w, owner);
      const ent = await stock(w, owner, 'boost_premium', { days: 14, source: 'grant' });
      const actor = await w.asUser(owner);
      const applied = await applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium' });
      expect(applied).toMatchObject({ kind: 'premium', status: 'active', duration_days: 14, source: 'grant' });
      expect(hoursBetween(new Date(applied.starts_at), new Date(applied.ends_at!))).toBe(14 * 24);

      await w.asService();
      expect((await w.one<{ status: string; c: string }>(`SELECT status::text, consumed_by_listing_id::text AS c FROM entitlements WHERE id = $1::uuid`, ent))).toEqual({ status: 'consumed', c: lid });
      expect((await w.rows(`SELECT 1 FROM entitlement_ledger WHERE entitlement_id = $1::uuid AND event = 'consumed' AND listing_id = $2::uuid`, ent, lid))).toHaveLength(1);
      expect(await w.rows(`SELECT kind FROM active_listing_boosts WHERE listing_id = $1::uuid`, lid)).toEqual([{ kind: 'premium' }]);
    }));

  it('an `under_offer` listing can be boosted; draft, paused, pending, expired and closed ones cannot', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await stock(w, owner, 'boost_premium');
      const cases: Array<[string, string | null]> = [
        ['under_offer', null], ['active', null],
        ['draft', 'listing_not_boostable'], ['paused', 'listing_not_boostable'], ['pending_review', 'listing_not_boostable'],
        ['expired', 'listing_not_boostable'], ['rejected', 'listing_not_boostable'], ['sold', 'listing_not_boostable'],
      ];
      for (const [status, expected] of cases) {
        await w.asService();
        const lid = await live(w, owner, { status });
        const actor = await w.asUser(owner);
        const got = await w.refusal(() => applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium' }));
        expect(got, status).toBe(expected);
      }
    }));

  it('one live Premium and one live Featured per listing: a second of the same kind is refused and spends nothing; the other kind is fine', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_premium');
      const second = await stock(w, owner, 'boost_premium');
      await stock(w, owner, 'boost_featured');
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium' });
      expect(await w.refusal(() => applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium' }))).toBe('boost_already_applied');
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' });
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM entitlements WHERE id = $1::uuid`, second)).status).toBe('available');
    }));

  it('with no stock it is `boost_unavailable`, and there is no free-window mint for a boost (billing off does not matter)', () =>
    inWorld(async (w) => {
      await setCfg(w, { billing_enforce: false });
      const owner = await w.lister();
      const lid = await live(w, owner);
      const actor = await w.asUser(owner);
      for (const kind of ['premium', 'featured', 'refresh'] as const) {
        expect(await w.refusal(() => applyBoost(w.tx, actor, { listing_id: lid, kind })), kind).toBe('boost_unavailable');
      }
    }));

  it('spends credit before an order unit, and `duration_days` picks which stock when the lister holds several', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const [a, b, c] = [await live(w, owner), await live(w, owner), await live(w, owner)];
      const paid7 = await stock(w, owner, 'boost_premium', { days: 7, source: 'order', createdAt: new Date(Date.now() - 5 * DAY).toISOString() });
      const paid30 = await stock(w, owner, 'boost_premium', { days: 30, source: 'order', createdAt: new Date(Date.now() - 4 * DAY).toISOString() });
      const credit14 = await stock(w, owner, 'boost_premium', { days: 14, source: 'credit' });
      const actor = await w.asUser(owner);
      expect((await applyBoost(w.tx, actor, { listing_id: a, kind: 'premium' })).duration_days).toBe(14); // the credit first
      expect((await applyBoost(w.tx, actor, { listing_id: b, kind: 'premium', duration_days: 30 })).duration_days).toBe(30); // asked for
      expect((await applyBoost(w.tx, actor, { listing_id: c, kind: 'premium' })).duration_days).toBe(7); // what is left
      await w.asService();
      const states = await w.rows<{ id: string; status: string }>(`SELECT id, status::text FROM entitlements WHERE id = ANY($1::uuid[])`, [paid7, paid30, credit14]);
      expect(states.every((s) => s.status === 'consumed')).toBe(true);
    }));

  it('a duration the lister holds none of is `boost_unavailable`, and a Refresh takes no duration', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_premium', { days: 7 });
      await stock(w, owner, 'refresh');
      const actor = await w.asUser(owner);
      expect(await w.refusal(() => applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium', duration_days: 30 }))).toBe('boost_unavailable');
      expect(await w.refusal(() => applyBoost(w.tx, actor, { listing_id: lid, kind: 'refresh', duration_days: 7 }))).toBe('invalid_duration');
    }));

  it('only the owner: a stranger cannot see the listing, staff are refused by the matrix, a suspended owner by account_suspended', () =>
    inWorld(async (w) => {
      const [owner, stranger] = [await w.lister(), await w.lister()];
      const moderator = await w.profile('moderator');
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_premium');
      await stock(w, stranger, 'boost_premium');
      const asStranger = await w.asUser(stranger);
      expect(await w.refusal(() => applyBoost(w.tx, asStranger, { listing_id: lid, kind: 'premium' }))).toBe('not_found');
      const asMod = await w.asUser(moderator);
      expect(await w.refusal(() => applyBoost(w.tx, asMod, { listing_id: lid, kind: 'premium' }))).toBe('forbidden');
      // the SQL door is its own wall: a stranger who skips the service is refused too
      await w.asUser(stranger);
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._apply_boost($1::uuid, 'premium'::"BoostKind", NULL)`, lid))).toMatch(/not_found|forbidden/);
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, owner);
      const asSuspended = await w.asUser(owner);
      expect(await w.refusal(() => applyBoost(w.tx, asSuspended, { listing_id: lid, kind: 'premium' }))).toBe('account_suspended');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Refresh
// ---------------------------------------------------------------------------------------------------------------------

d('Refresh', () => {
  it('moves ranked_at to now and never published_at, and is recorded as an ended boost', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await live(w, owner);
      await w.asService();
      await w.rows(`UPDATE listings SET ranked_at = now() - interval '20 days', published_at = now() - interval '25 days' WHERE id = $1::uuid`, lid);
      const before = await w.one<{ ranked_at: Date; published_at: Date }>(`SELECT ranked_at, published_at FROM listings WHERE id = $1::uuid`, lid);
      await stock(w, owner, 'refresh');
      const actor = await w.asUser(owner);
      const applied = await applyBoost(w.tx, actor, { listing_id: lid, kind: 'refresh' });
      expect(applied).toMatchObject({ kind: 'refresh', status: 'ended', ends_at: null, duration_days: null });
      await w.asService();
      const after = await w.one<{ ranked_at: Date; published_at: Date; fresh: boolean }>(
        `SELECT ranked_at, published_at, ranked_at >= now() AS fresh FROM listings WHERE id = $1::uuid`, lid);
      expect(after.fresh).toBe(true);
      expect(after.ranked_at.getTime()).toBeGreaterThan(before.ranked_at.getTime() + 19 * DAY);
      expect(after.published_at.getTime()).toBe(before.published_at.getTime());
      expect(await boosts(w, lid)).toMatchObject([{ kind: 'refresh', status: 'ended', ends_at: null }]);
      // a Refresh is not a live boost: nothing in the view, no badge
      expect(await w.rows(`SELECT 1 FROM active_listing_boosts WHERE listing_id = $1::uuid`, lid)).toHaveLength(0);
    }));

  it('one per listing per 24 hours: refused inside the window, allowed just after it, and another listing is not held up', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const [a, b] = [await live(w, owner), await live(w, owner)];
      for (let i = 0; i < 4; i++) await stock(w, owner, 'refresh');
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: a, kind: 'refresh' });
      expect(await w.refusal(() => applyBoost(w.tx, actor, { listing_id: a, kind: 'refresh' }))).toBe('refresh_too_soon');
      await applyBoost(w.tx, actor, { listing_id: b, kind: 'refresh' });

      await w.asService();
      await w.rows(`UPDATE listing_boosts SET starts_at = now() - interval '23 hours 59 minutes' WHERE listing_id = $1::uuid`, a);
      await w.asUser(owner);
      expect(await w.refusal(() => applyBoost(w.tx, actor, { listing_id: a, kind: 'refresh' }))).toBe('refresh_too_soon');
      await w.asService();
      await w.rows(`UPDATE listing_boosts SET starts_at = now() - interval '24 hours 1 minute' WHERE listing_id = $1::uuid`, a);
      await w.asUser(owner);
      expect((await applyBoost(w.tx, actor, { listing_id: a, kind: 'refresh' })).status).toBe('ended');
      // the refused attempts spent nothing: 4 bought, 3 used
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid AND status = 'available'`, owner)).n).toBe(1);
    }));

  it('a pack is spent one at a time', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await live(w, owner);
      for (let i = 0; i < 5; i++) await stock(w, owner, 'refresh');
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'refresh' });
      await w.asService();
      const states = await w.rows<{ status: string; n: number }>(`SELECT status::text, count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid GROUP BY 1 ORDER BY 1`, owner);
      expect(states).toEqual([{ status: 'available', n: 4 }, { status: 'consumed', n: 1 }]);
    }));

  it('a Refresh cannot be cancelled', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await live(w, owner);
      await stock(w, owner, 'refresh');
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'refresh' });
      const [row] = await boosts(w, lid);
      await w.asUser(owner);
      expect(await w.refusal(() => cancelBoost(w.tx, actor, { boost_id: row!.id }))).toBe('invalid_status');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Featured inventory
// ---------------------------------------------------------------------------------------------------------------------

d('Featured inventory per city', () => {
  /** `featured_slots_per_city = 1`, so a city holds 3 at a time; three boosts of 7, 14 and 30 days fill it. */
  async function fillCity(w: World): Promise<{ owner: string; ids: string[]; ends: Date[] }> {
    await setCfg(w, { featured_slots_per_city: 1 });
    const owner = await w.lister();
    const ids: string[] = [];
    const ends: Date[] = [];
    for (const days of [7, 14, 30]) {
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days });
      const actor = await w.asUser(owner);
      const a = await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' });
      expect(a.status).toBe('active');
      ids.push(lid);
      ends.push(new Date(a.ends_at!));
    }
    return { owner, ids, ends };
  }

  it('a fourth Featured boost in a full city is queued to the first end, with the date the plan showed beforehand', () =>
    inWorld(async (w) => {
      const { owner, ends } = await fillCity(w);
      await w.asService();
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 7 });
      const actor = await w.asUser(owner);
      const preview = await scheduleFeatured(w.tx, actor, { listing_id: lid, duration_days: 7 });
      expect(preview.queued).toBe(true);
      expect(new Date(preview.starts_at).getTime()).toBe(ends[0]!.getTime());

      const applied = await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' });
      expect(applied.status).toBe('scheduled');
      expect(new Date(applied.starts_at).getTime()).toBe(ends[0]!.getTime());
      expect(hoursBetween(new Date(applied.starts_at), new Date(applied.ends_at!))).toBe(7 * 24);
      // queued is not live: no badge, nothing in the view
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM active_listing_boosts WHERE listing_id = $1::uuid`, lid)).toHaveLength(0);
    }));

  it('a city with room starts the boost now; another city is not affected by a full one', () =>
    inWorld(async (w) => {
      await fillCity(w);
      await w.asService();
      const other = await w.lister();
      const c = await w.one<{ id: string }>(`INSERT INTO cities (name) VALUES ('Other ' || gen_random_uuid()) RETURNING id`);
      const sc = await w.one<{ id: string }>(`INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'Elsewhere') RETURNING id`, c.id);
      const lid = await live(w, other);
      await w.rows(`UPDATE listings SET sub_city_id = $2::uuid WHERE id = $1::uuid`, lid, sc.id);
      await stock(w, other, 'boost_featured', { days: 7 });
      const actor = await w.asUser(other);
      expect((await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' })).status).toBe('active');
    }));

  it('queues several in turn: the fifth waits behind the fourth where a window needs the room', () =>
    inWorld(async (w) => {
      const { owner, ends } = await fillCity(w);
      const starts: Date[] = [];
      for (const days of [7, 7]) {
        await w.asService();
        const lid = await live(w, owner);
        await stock(w, owner, 'boost_featured', { days });
        const actor = await w.asUser(owner);
        starts.push(new Date((await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' })).starts_at));
      }
      // the 7-day boost ends first (day 7) and the 14-day second (day 14): the fourth takes the first room, the fifth the second
      expect(starts[0]!.getTime()).toBe(ends[0]!.getTime());
      expect(starts[1]!.getTime()).toBe(ends[1]!.getTime());
    }));

  it('the cron brings a queued boost forward when a cancellation frees room, and starts it, telling the lister', () =>
    inWorld(async (w) => {
      const { owner, ids } = await fillCity(w);
      await w.asService();
      const waiting = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 7 });
      const actor = await w.asUser(owner);
      expect((await applyBoost(w.tx, actor, { listing_id: waiting, kind: 'featured' })).status).toBe('scheduled');

      // the lister takes the 30-day boost off the first listing
      const [first] = await boosts(w, ids[2]!);
      await w.asUser(owner);
      await cancelBoost(w.tx, actor, { boost_id: first!.id });
      await w.asService();
      expect((await boosts(w, waiting))[0]!.status).toBe('scheduled'); // not until the cron runs

      const tick = await runBoostTick(w.tx);
      expect(tick).toMatchObject({ rescheduled: 1, started: 1 });
      const [b] = await boosts(w, waiting);
      expect(b!.status).toBe('active');
      expect(b!.starts_at.getTime()).toBeLessThanOrEqual(Date.now() + 5000);
      const told = await jobs(w, 'boost.started');
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({ recipient_id: owner, entity_id: waiting, vars: { kind: 'featured' } });
    }));

  it('a queued boost starts on its own date, not before', () =>
    inWorld(async (w) => {
      const { owner } = await fillCity(w);
      await w.asService();
      const waiting = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 7 });
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: waiting, kind: 'featured' });
      await w.asService();
      expect(await runBoostTick(w.tx)).toMatchObject({ started: 0, rescheduled: 0 });
      const [queued] = await boosts(w, waiting);
      expect(queued!.status).toBe('scheduled');
      // time passes: the 7-day boost ends and the queued one's date arrives
      const [first] = await boosts(w, (await w.rows<{ listing_id: string }>(`SELECT listing_id FROM listing_boosts WHERE duration_days = 7 AND status = 'active' LIMIT 1`))[0]!.listing_id);
      await setWindow(w, first!.id, -7, -0.001);
      await setWindow(w, queued!.id, -0.001, 7);
      expect(await runBoostTick(w.tx)).toMatchObject({ ended: 1, started: 1 });
      expect((await boosts(w, waiting))[0]!.status).toBe('active');
    }));

  it('two ends exactly at the same moment free two places', () =>
    inWorld(async (w) => {
      await setCfg(w, { featured_slots_per_city: 1 });
      const owner = await w.lister();
      const first: string[] = [];
      for (let i = 0; i < 3; i++) {
        const lid = await live(w, owner);
        await stock(w, owner, 'boost_featured', { days: 7 });
        const actor = await w.asUser(owner);
        await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' });
        first.push(lid);
        await w.asService();
      }
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 7 });
      const actor = await w.asUser(owner);
      const a = await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' });
      // all three end together at day 7, so the fourth starts then, and a fifth fits beside it
      expect(a.status).toBe('scheduled');
      const lid2 = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 7 });
      await w.asUser(owner);
      const b = await applyBoost(w.tx, actor, { listing_id: lid2, kind: 'featured' });
      expect(b.starts_at).toBe(a.starts_at);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Cancelling and credit
// ---------------------------------------------------------------------------------------------------------------------

d('cancelling a boost', () => {
  async function runningPremium(w: World, daysLeft: number) {
    const owner = await w.lister();
    const lid = await live(w, owner);
    await stock(w, owner, 'boost_premium', { days: 30 });
    const actor = await w.asUser(owner);
    await applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium' });
    const [b] = await boosts(w, lid);
    await setWindow(w, b!.id, daysLeft - 30, daysLeft);
    await w.asUser(owner);
    return { owner, lid, actor, boostId: b!.id };
  }

  it('3 or more whole days left come back as a credit of the same kind and that many days', () =>
    inWorld(async (w) => {
      const { owner, lid, actor, boostId } = await runningPremium(w, 5.5);
      const res = await cancelBoost(w.tx, actor, { boost_id: boostId });
      expect(res).toMatchObject({ credited: true, days_credited: 5 });
      await w.asService();
      const credit = await w.one<{ kind: string; days: number; source: string; status: string; user_id: string }>(
        `SELECT kind::text, duration_days AS days, source::text, status::text, user_id FROM entitlements WHERE id = $1::uuid`, res.credit_id);
      expect(credit).toEqual({ kind: 'boost_premium', days: 5, source: 'credit', status: 'available', user_id: owner });
      expect((await boosts(w, lid))[0]).toMatchObject({ status: 'cancelled', credit: res.credit_id });
      expect(await w.rows(`SELECT 1 FROM active_listing_boosts WHERE listing_id = $1::uuid`, lid)).toHaveLength(0);
      // and the credit is spendable, first, on another listing
      const other = await live(w, owner);
      await w.asUser(owner);
      expect(await applyBoost(w.tx, actor, { listing_id: other, kind: 'premium' })).toMatchObject({ source: 'credit', duration_days: 5 });
    }));

  it('the boundary: 3 days and a minute left is credited 3, 2 days 23 hours left is not credited', () =>
    inWorld(async (w) => {
      const over = await runningPremium(w, 3 + 1 / 1440);
      expect(await cancelBoost(w.tx, over.actor, { boost_id: over.boostId })).toMatchObject({ credited: true, days_credited: 3 });
      await w.asService();
      const under = await runningPremium(w, 3 - 1 / 24);
      expect(await cancelBoost(w.tx, under.actor, { boost_id: under.boostId })).toEqual({ credited: false, days_credited: 0, credit_id: null });
    }));

  it('a queued boost gives back its whole duration', () =>
    inWorld(async (w) => {
      await setCfg(w, { featured_slots_per_city: 1 });
      const owner = await w.lister();
      for (let i = 0; i < 3; i++) {
        const l = await live(w, owner);
        await stock(w, owner, 'boost_featured', { days: 14 });
        const a = await w.asUser(owner);
        await applyBoost(w.tx, a, { listing_id: l, kind: 'featured' });
        await w.asService();
      }
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 14 });
      const actor = await w.asUser(owner);
      expect((await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' })).status).toBe('scheduled');
      const [b] = await boosts(w, lid);
      await w.asUser(owner);
      expect(await cancelBoost(w.tx, actor, { boost_id: b!.id })).toMatchObject({ credited: true, days_credited: 14 });
    }));

  it('only the owner can cancel, and a boost that is already over cannot be', () =>
    inWorld(async (w) => {
      const { owner, lid, actor, boostId } = await runningPremium(w, 10);
      await w.asService();
      const stranger = await w.lister();
      const asStranger = await w.asUser(stranger);
      expect(await w.refusal(() => cancelBoost(w.tx, asStranger, { boost_id: boostId }))).toBe('not_found');
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._cancel_my_boost($1::uuid)`, boostId))).toMatch(/forbidden/);
      await w.asUser(owner);
      await cancelBoost(w.tx, actor, { boost_id: boostId });
      expect(await w.refusal(() => cancelBoost(w.tx, actor, { boost_id: boostId }))).toBe('invalid_status');
      void lid;
    }));

  it.each([
    ['archived'], ['rented'], ['sold'], ['removed'],
  ])('a listing that becomes %s cancels its boosts, credits what is left and tells the lister', (terminal) =>
    inWorld(async (w) => {
      const { owner, lid, boostId } = await runningPremium(w, 12.5);
      await w.asService();
      const moderator = await w.profile('moderator');
      await w.asUser(terminal === 'removed' ? moderator : owner);
      await w.rows(`SELECT public._move_listing($1::uuid, $2::"ListingStatus", NULL, NULL, $3)`, lid, terminal, terminal === 'removed' ? 'prohibited_content' : null);
      await w.asService();
      const [b] = await boosts(w, lid);
      expect(b).toMatchObject({ status: 'cancelled' });
      const credit = await w.one<{ days: number; kind: string; user_id: string }>(
        `SELECT duration_days AS days, kind::text, user_id FROM entitlements WHERE id = $1::uuid`, b!.credit);
      expect(credit).toEqual({ days: 12, kind: 'boost_premium', user_id: owner });
      const told = await jobs(w, 'boost.cancelled');
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({ recipient_id: owner, entity_id: lid, vars: { kind: 'premium', days: 12 } });
      expect(await w.rows(`SELECT 1 FROM audit_logs WHERE action = 'boost_cancelled' AND entity_id = $1::uuid`, lid)).toHaveLength(1);
      void boostId;
    }));

  it('pausing, expiring or sending a listing back for review does NOT cancel the boost (the clock runs)', () =>
    inWorld(async (w) => {
      const { owner, lid } = await runningPremium(w, 10);
      await w.rows(`SELECT public._move_listing($1::uuid, 'paused'::"ListingStatus")`, lid);
      await w.asService();
      expect((await boosts(w, lid))[0]!.status).toBe('active');
      // ... but a paused listing is not discoverable, so nothing shows
      expect(await w.rows(`SELECT 1 FROM active_listing_boosts WHERE listing_id = $1::uuid`, lid)).toHaveLength(0);
      expect(await w.rows(`SELECT 1 FROM mobile_listings WHERE id = $1::uuid`, lid)).toHaveLength(0);
      await w.asUser(owner);
      await w.rows(`SELECT public._move_listing($1::uuid, 'active'::"ListingStatus")`, lid);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM active_listing_boosts WHERE listing_id = $1::uuid`, lid)).toHaveLength(1);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The cron
// ---------------------------------------------------------------------------------------------------------------------

d('the boost-expiry pass', () => {
  async function running(w: World, kind: 'premium' | 'featured', days = 7) {
    const owner = await w.lister();
    const lid = await live(w, owner);
    await stock(w, owner, kind === 'premium' ? 'boost_premium' : 'boost_featured', { days });
    const actor = await w.asUser(owner);
    await applyBoost(w.tx, actor, { listing_id: lid, kind });
    await w.asService();
    const [b] = await boosts(w, lid);
    return { owner, lid, boostId: b!.id };
  }

  it('ends a boost whose time is up, and only that one', () =>
    inWorld(async (w) => {
      const done = await running(w, 'premium');
      const going = await running(w, 'premium');
      await setWindow(w, done.boostId, -7, -0.001);
      expect(await runBoostTick(w.tx)).toMatchObject({ ended: 1 });
      expect((await boosts(w, done.lid))[0]!.status).toBe('ended');
      expect((await boosts(w, going.lid))[0]!.status).toBe('active');
      expect(await runBoostTick(w.tx)).toMatchObject({ ended: 0 });
      // an ended boost shows nothing even before the cron looked: the view reads the clock, not the status
    }));

  it('the view reads the clock, so a boost past its end shows nothing even if the cron has not run', () =>
    inWorld(async (w) => {
      const b = await running(w, 'premium');
      await setWindow(w, b.boostId, -7, -0.001);
      expect((await boosts(w, b.lid))[0]!.status).toBe('active');
      expect(await w.rows(`SELECT 1 FROM active_listing_boosts WHERE listing_id = $1::uuid`, b.lid)).toHaveLength(0);
      const row = await w.one<{ listing_badges: string[] }>(`SELECT listing_badges FROM mobile_listings WHERE id = $1::uuid`, b.lid);
      expect(row.listing_badges).not.toContain('premium');
    }));

  it('warns once, a day before it ends, and not for a boost with more time left', () =>
    inWorld(async (w) => {
      const soon = await running(w, 'premium');
      const later = await running(w, 'featured', 30);
      await setWindow(w, soon.boostId, -6.5, 0.5);
      expect(await runBoostTick(w.tx)).toMatchObject({ ending_notices: 1 });
      const told = await jobs(w, 'boost.ending');
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({ recipient_id: soon.owner, entity_id: soon.lid, vars: { kind: 'premium' } });
      expect(await runBoostTick(w.tx)).toMatchObject({ ending_notices: 0 });
      expect(await jobs(w, 'boost.ending')).toHaveLength(1);
      void later;
    }));

  it('a queued boost whose whole window passed while the cron was down is cancelled, not started', () =>
    inWorld(async (w) => {
      await setCfg(w, { featured_slots_per_city: 1 });
      const owner = await w.lister();
      for (let i = 0; i < 3; i++) {
        const l = await live(w, owner);
        await stock(w, owner, 'boost_featured', { days: 7 });
        const a = await w.asUser(owner);
        await applyBoost(w.tx, a, { listing_id: l, kind: 'featured' });
        await w.asService();
      }
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 7 });
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' });
      const [q] = await boosts(w, lid);
      await setWindow(w, q!.id, -8, -1);
      await runBoostTick(w.tx);
      expect((await boosts(w, lid))[0]).toMatchObject({ status: 'cancelled' });
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The sheet, the order, the badge
// ---------------------------------------------------------------------------------------------------------------------

/** A boost product switched on with a price in force (the catalog ships them off and unpriced, decision Q1). */
async function sell(w: World, code: string, amount = 500): Promise<string> {
  await w.asService();
  const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code);
  await w.rows(`INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, $2, clock_timestamp() - interval '1 second')`, p.id, amount);
  await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  return p.id;
}

d('the Boost sheet (getBoostPlan)', () => {
  it('says what a live listing can take, what is running and held, and what is on sale; with the Featured date', () =>
    inWorld(async (w) => {
      await setCfg(w, { featured_slots_per_city: 1 });
      const owner = await w.lister();
      const lid = await live(w, owner);
      await sell(w, 'boost_premium_7d', 300);
      await sell(w, 'boost_featured_14d', 900);
      await sell(w, 'boost_refresh_pack_5', 200);
      await stock(w, owner, 'boost_premium', { days: 7 });
      await stock(w, owner, 'refresh');
      await stock(w, owner, 'refresh');
      const actor = await w.asUser(owner);
      const plan = await getBoostPlan(w.tx, actor, { listing_id: lid });
      expect(plan).toMatchObject({ boostable: true, status: 'active', billing_enforce: false });
      expect(plan.blockers.map((b) => [b.kind, b.blocker])).toEqual([['premium', null], ['featured', null], ['refresh', null]]);
      expect(plan.stock).toEqual([
        { kind: 'premium', duration_days: 7, count: 1 },
        { kind: 'refresh', duration_days: null, count: 2 },
      ]);
      expect(plan.options.map((o) => [o.kind, o.duration_days ?? o.pack_size, o.total])).toEqual([
        ['premium', 7, '300.00'], ['featured', 14, '900.00'], ['refresh', 5, '200.00'],
      ]);
      const featured = plan.options.find((o) => o.kind === 'featured')!;
      expect(featured).toMatchObject({ queued: false });
      expect(featured.starts_at).not.toBeNull();
      expect(plan.options.find((o) => o.kind === 'premium')!.starts_at).toBeNull();

      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium' });
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'refresh' });
      const after = await getBoostPlan(w.tx, actor, { listing_id: lid });
      expect(after.blockers.find((b) => b.kind === 'premium')!.blocker).toBe('boost_already_applied');
      const refresh = after.blockers.find((b) => b.kind === 'refresh')!;
      expect(refresh.blocker).toBe('refresh_too_soon');
      expect(hoursBetween(new Date(), new Date(refresh.next_at!))).toBeGreaterThanOrEqual(23);
      expect(after.boosts.filter((b) => b.status === 'active').map((b) => b.kind)).toEqual(['premium']);
    }));

  it('a paused listing says it cannot take one; a stranger cannot read the sheet', () =>
    inWorld(async (w) => {
      const [owner, stranger] = [await w.lister(), await w.lister()];
      const lid = await live(w, owner, { status: 'paused' });
      const actor = await w.asUser(owner);
      const plan = await getBoostPlan(w.tx, actor, { listing_id: lid });
      expect(plan.boostable).toBe(false);
      expect(plan.blockers.every((b) => b.blocker === 'listing_not_boostable')).toBe(true);
      const asStranger = await w.asUser(stranger);
      expect(await w.refusal(() => getBoostPlan(w.tx, asStranger, { listing_id: lid }))).toBe('not_found');
    }));

  it('the Featured date on offer equals the date the boost then gets', () =>
    inWorld(async (w) => {
      await setCfg(w, { featured_slots_per_city: 1 });
      await sell(w, 'boost_featured_7d');
      const owner = await w.lister();
      for (const days of [7, 14, 30]) {
        const l = await live(w, owner);
        await stock(w, owner, 'boost_featured', { days });
        const a = await w.asUser(owner);
        await applyBoost(w.tx, a, { listing_id: l, kind: 'featured' });
        await w.asService();
      }
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 7 });
      const actor = await w.asUser(owner);
      const offered = (await getBoostPlan(w.tx, actor, { listing_id: lid })).options.find((o) => o.kind === 'featured')!;
      expect(offered.queued).toBe(true);
      expect((await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' })).starts_at).toBe(offered.starts_at);
    }));
});

d('buying a boost for a listing', () => {
  async function bought(w: World, code: string, listingId: string, buyer: string) {
    await w.asService();
    const productId = await sell(w, code, 400);
    const financeId = await w.profile('finance');
    const actor = await w.asUser(buyer);
    const order = await openBoostOrder(w.tx, actor, { listing_id: listingId, product_id: productId });
    // the receipt step is the buyer's, and its door is S4.2's; here the order simply waits for Finance
    await w.asService();
    await w.rows(`SELECT set_config('gezalink.transition', 'order', true)`);
    await w.rows(`UPDATE orders SET status = 'payment_submitted' WHERE id = $1::uuid`, order.id);
    await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
    return { order, financeId };
  }

  it('Finance’s confirmation applies the boost to the listing, in the same transaction', () =>
    inWorld(async (w) => {
      const buyer = await w.lister();
      const lid = await live(w, buyer);
      const { order, financeId } = await bought(w, 'boost_premium_14d', lid, buyer);
      const finance = await w.asUser(financeId);
      await confirmPayment(w.tx, finance, { order_id: order.id });
      await w.asService();
      const [b] = await boosts(w, lid);
      expect(b).toMatchObject({ kind: 'premium', status: 'active', duration_days: 14 });
      expect((await w.one<{ status: string }>(`SELECT status::text FROM entitlements WHERE id = (SELECT entitlement_id FROM listing_boosts WHERE id = $1::uuid)`, b!.id)).status).toBe('consumed');
    }));

  it('a pack of five refreshes applies one now and keeps four in stock', () =>
    inWorld(async (w) => {
      const buyer = await w.lister();
      const lid = await live(w, buyer);
      const { order, financeId } = await bought(w, 'boost_refresh_pack_5', lid, buyer);
      const finance = await w.asUser(financeId);
      await confirmPayment(w.tx, finance, { order_id: order.id });
      await w.asService();
      expect((await boosts(w, lid)).map((b) => b.kind)).toEqual(['refresh']);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid AND kind = 'refresh' AND status = 'available'`, buyer)).n).toBe(4);
    }));

  it('a listing that cannot take it now leaves the unit in stock for the lister to spend later', () =>
    inWorld(async (w) => {
      const buyer = await w.lister();
      const lid = await live(w, buyer);
      const { order, financeId } = await bought(w, 'boost_premium_7d', lid, buyer);
      await w.asService();
      await w.rows(`SELECT set_config('gezalink.transition', 'listing', true)`);
      await w.rows(`UPDATE listings SET status = 'paused' WHERE id = $1::uuid`, lid);
      await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
      const finance = await w.asUser(financeId);
      await confirmPayment(w.tx, finance, { order_id: order.id });
      await w.asService();
      expect(await boosts(w, lid)).toHaveLength(0);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid AND kind = 'boost_premium' AND status = 'available'`, buyer)).n).toBe(1);
    }));

  it('refuses to open an order for a listing that is not live, a product that is not a boost, or someone else’s listing', () =>
    inWorld(async (w) => {
      const [buyer, stranger] = [await w.lister(), await w.lister()];
      const paused = await live(w, buyer, { status: 'paused' });
      const ok = await live(w, buyer);
      const boostProduct = await sell(w, 'boost_premium_7d');
      const postingProduct = await sell(w, 'posting_fee_rent_residential_30d');
      const actor = await w.asUser(buyer);
      expect(await w.refusal(() => openBoostOrder(w.tx, actor, { listing_id: paused, product_id: boostProduct }))).toBe('listing_not_boostable');
      expect(await w.refusal(() => openBoostOrder(w.tx, actor, { listing_id: ok, product_id: postingProduct }))).toBe('product_not_available');
      const asStranger = await w.asUser(stranger);
      expect(await w.refusal(() => openBoostOrder(w.tx, asStranger, { listing_id: ok, product_id: boostProduct }))).toBe('not_found');
    }));
});

d('the badge, the quality score and the write wall', () => {
  it('premium and featured reach mobile_listings.listing_badges, featured first, ahead of the listing’s own state', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await live(w, owner, { status: 'under_offer' });
      await stock(w, owner, 'boost_premium');
      await stock(w, owner, 'boost_featured');
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium' });
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'featured' });
      await w.asService();
      const row = await w.one<{ listing_badges: string[]; published_at: Date | null; quality_score: number; city_id: string }>(
        `SELECT listing_badges, published_at, quality_score, city_id FROM mobile_listings WHERE id = $1::uuid`, lid);
      expect(row.listing_badges).toEqual(['featured', 'premium', 'under_offer']);
      expect(row.published_at).not.toBeNull();
      expect(row.city_id).toBeTruthy();
    }));

  it('the quality score is photos x 4 (to 10) + description / 50 (to 20) + 40 for a document badge, and is refreshed by the cron', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const bare = await live(w, owner, { photos: 0, description: 'x'.repeat(40) });
      const rich = await live(w, owner, { photos: 12, description: 'x'.repeat(2000) });
      const mid = await live(w, owner, { photos: 3, description: 'x'.repeat(100) });
      expect(await refreshListingQuality(w.tx)).toBeGreaterThanOrEqual(2);
      const score = async (id: string) => (await w.one<{ q: number }>(`SELECT quality_score AS q FROM listings WHERE id = $1::uuid`, id)).q;
      expect(await score(bare)).toBe(0);
      expect(await score(mid)).toBe(3 * 4 + 2);
      expect(await score(rich)).toBe(10 * 4 + 20);
      // an approved ID adds 40; the phone badge (every lister has one) does not
      await w.rows(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1::uuid, 'identity', 'approved')`, owner);
      await refreshListingQuality(w.tx);
      expect(await score(mid)).toBe(3 * 4 + 2 + 40);
      expect(await refreshListingQuality(w.tx)).toBe(0); // nothing changed, nothing written
    }));

  it('nobody can write a boost but a door: no INSERT, UPDATE or DELETE for authenticated, and an owner reads only their own', () =>
    inWorld(async (w) => {
      const [owner, stranger] = [await w.lister(), await w.lister()];
      const lid = await live(w, owner);
      await stock(w, owner, 'boost_premium');
      const actor = await w.asUser(owner);
      await applyBoost(w.tx, actor, { listing_id: lid, kind: 'premium' });
      expect(await w.rows(`SELECT 1 FROM listing_boosts`)).toHaveLength(1);
      const ent = (await w.one<{ id: string }>(`SELECT id FROM entitlements WHERE user_id = $1::uuid`, owner)).id;
      expect(await w.refusal(() => w.rows(`UPDATE listing_boosts SET status = 'ended'`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`UPDATE listing_boosts SET ends_at = now() + interval '1000 days'`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`DELETE FROM listing_boosts`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`INSERT INTO listing_boosts (listing_id, kind, entitlement_id, starts_at, ends_at, status, duration_days) VALUES ($1::uuid, 'premium', $2::uuid, now(), now() + interval '9 days', 'active', 9)`, lid, ent))).toMatch(/permission denied/);
      await w.asUser(stranger);
      expect(await w.rows(`SELECT 1 FROM listing_boosts`)).toHaveLength(0);
      // the internal functions are not callable by a request role
      for (const fn of ['_start_boost(' + `'${lid}'::uuid, 'premium'::"BoostKind", '${ent}'::uuid, 9)`, '_boost_tick()', '_refresh_listing_quality()', `_cancel_boost_row('${lid}'::uuid, 'x', NULL, false)`]) {
        expect(await w.refusal(() => w.rows(`SELECT * FROM public.${fn}`)), fn).toMatch(/permission denied/);
      }
      void codeOf;
    }));

  it('the settings: premium_slots_per_page 3, featured_slots_per_city 4 by default; unknown keys are still refused', () =>
    inWorld(async (w) => {
      await w.asService();
      expect((await w.one<{ a: string; b: string }>(`SELECT public._cfg('premium_slots_per_page')::text AS a, public._cfg('featured_slots_per_city')::text AS b`))).toEqual({ a: '3', b: '4' });
      expect(await w.refusal(() => w.rows(`SELECT public._cfg('premium_slots')`))).toMatch(/unknown_setting/);
      expect(await w.refusal(() => setCfg(w, { premium_slots_per_page: 0 }))).toMatch(/ck_sysconfig_premium_slots/);
      expect(await w.refusal(() => setCfg(w, { featured_slots_per_city: 21 }))).toMatch(/ck_sysconfig_featured_slots/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The status guard
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(!hasDb)('boost status guard (S0.4 assertTransitionGuarded)', () => {
  let tx: Tx;
  let listing: string;
  let owner: string;
  let n = 0;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      owner = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T guard', 'user') RETURNING id`);
      const city = await idOf(tx, `INSERT INTO cities (name) VALUES ('G ' || gen_random_uuid()) RETURNING id`);
      const sub = await idOf(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'G') RETURNING id`, [city]);
      listing = await idOf(
        tx,
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at)
         VALUES ('A guard test listing', 1, 'apartment', 'rent', $1::uuid, $2::uuid, 'active', now()) RETURNING id`,
        [sub, owner],
      );
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  const rowIn = async (from: string) => {
    const ent = await idOf(tx, `INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'boost_premium', 7, 'grant') RETURNING id`, [owner]);
    n += 1;
    return idOf(
      tx,
      `INSERT INTO listing_boosts (listing_id, kind, entitlement_id, starts_at, ends_at, duration_days, status, cancelled_at)
       VALUES ($1::uuid, 'premium', $2::uuid, now(), now() + interval '7 days', 7, $3::"BoostStatus", CASE WHEN $3 = 'cancelled' THEN now() END) RETURNING id`,
      [listing, ent, from],
    );
  };

  it.each([
    ['scheduled', 'active'],
    ['scheduled', 'cancelled'],
    ['active', 'ended'],
    ['active', 'cancelled'],
    // the ways that must not exist
    ['scheduled', 'ended'],
    ['active', 'scheduled'],
    ['ended', 'active'],
    ['ended', 'cancelled'],
    ['cancelled', 'active'],
    ['cancelled', 'scheduled'],
  ])('boost: %s -> %s', async (from, to) => {
    await assertTransitionGuarded(tx, 'listing_boosts', from, to, rowIn);
    expect(n).toBeGreaterThan(0);
  });

  it('the graph is exactly the four edges, in enforce mode', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'boost' ORDER BY 1, 2`);
    expect(rows).toEqual([
      { f: 'active', t: 'cancelled' },
      { f: 'active', t: 'ended' },
      { f: 'scheduled', t: 'active' },
      { f: 'scheduled', t: 'cancelled' },
    ]);
    const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'boost'`);
    expect(mode).toEqual([{ mode: 'enforce' }]);
  });

  it('the shape rules: a Refresh is ended with no end, a Featured boost needs a city, an end must follow its start', async () => {
    const ent = () => idOf(tx, `INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'boost_featured', 7, 'grant') RETURNING id`, [owner]);
    const attempt = async (sql: string, params: unknown[]) => {
      await tx.query('SAVEPOINT shape');
      try {
        await tx.query(sql, params);
        return null;
      } catch (e) {
        return String((e as Error).message);
      } finally {
        await tx.query('ROLLBACK TO SAVEPOINT shape');
      }
    };
    const base = `INSERT INTO listing_boosts (listing_id, kind, entitlement_id, starts_at, ends_at, duration_days, status) VALUES ($1::uuid, `;
    expect(await attempt(`${base}'featured', $2::uuid, now(), now() + interval '7 days', 7, 'active')`, [listing, await ent()])).toMatch(/ck_listing_boosts_shape/);
    expect(await attempt(`${base}'premium', $2::uuid, now(), now() - interval '1 day', 7, 'active')`, [listing, await ent()])).toMatch(/ck_listing_boosts_shape/);
    expect(await attempt(`${base}'refresh', $2::uuid, now(), NULL, NULL, 'active')`, [listing, await ent()])).toMatch(/ck_listing_boosts_shape/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The v1 Featured boosts (the S2.3 handoff, rule B1)
// ---------------------------------------------------------------------------------------------------------------------

d('the v1 Featured boosts the migration honours', () => {
  /** The handoff table exists only where the S2.3 move ran (production, the replica); here it is made inside the rolled-back transaction. */
  async function handoff(w: World, rows: Array<{ listing: string; startsDaysAgo: number | null; endsInDays: number }>): Promise<void> {
    await w.tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
    await w.tx.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS archive_v1`);
    await w.tx.$executeRawUnsafe(
      `CREATE TABLE archive_v1.v2_handoff_featured_boosts (source_id uuid PRIMARY KEY, listing_id uuid NOT NULL, requested_by_id uuid, duration_days integer, starts_at timestamptz, valid_until timestamptz)`);
    for (const r of rows) {
      await w.tx.$executeRawUnsafe(
        `INSERT INTO archive_v1.v2_handoff_featured_boosts (source_id, listing_id, duration_days, starts_at, valid_until)
         VALUES (gen_random_uuid(), $1::uuid, 30, CASE WHEN $2::int IS NULL THEN NULL ELSE now() - make_interval(days => $2::int) END, now() + make_interval(days => $3::int))`,
        r.listing, r.startsDaysAgo, r.endsInDays);
    }
    await w.asService();
  }

  it('a running v1 boost becomes a migration entitlement already consumed and an active Featured boost that ends when it would have', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const a = await live(w, owner);
      await handoff(w, [{ listing: a, startsDaysAgo: 10, endsInDays: 20 }]);
      expect((await w.one<{ source_rows: number; imported: number }>(`SELECT * FROM public._import_v1_featured_boosts()`))).toEqual({ source_rows: 1, imported: 1 });
      const [b] = await boosts(w, a);
      expect(b).toMatchObject({ kind: 'featured', status: 'active', duration_days: 30 });
      expect(b!.city_id).toBeTruthy();
      const ent = await w.one<{ source: string; status: string; user_id: string; kind: string; c: string }>(
        `SELECT e.source::text, e.status::text, e.user_id, e.kind::text, e.consumed_by_listing_id::text AS c FROM entitlements e JOIN listing_boosts lb ON lb.entitlement_id = e.id WHERE lb.listing_id = $1::uuid`, a);
      expect(ent).toEqual({ source: 'migration', status: 'consumed', user_id: owner, kind: 'boost_featured', c: a });
      expect(await w.rows(`SELECT 1 FROM active_listing_boosts WHERE listing_id = $1::uuid AND kind = 'featured'`, a)).toHaveLength(1);
      const events = await w.rows<{ event: string }>(`SELECT event FROM entitlement_ledger WHERE listing_id = $1::uuid ORDER BY at, id`, a);
      expect(events.map((e) => e.event)).toEqual(['granted', 'consumed']);
      // running it again moves nothing: the listing already has its live Featured boost
      expect((await w.one<{ imported: number }>(`SELECT imported FROM public._import_v1_featured_boosts()`)).imported).toBe(0);
    }));

  it('leaves behind a boost that already ended, a listing that is gone from the marketplace, and a second boost on the same listing (the longer wins)', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const [ok, sold, ended, twice] = [await live(w, owner), await live(w, owner, { status: 'sold' }), await live(w, owner), await live(w, owner)];
      await handoff(w, [
        { listing: ok, startsDaysAgo: null, endsInDays: 5 },
        { listing: sold, startsDaysAgo: 3, endsInDays: 10 },
        { listing: ended, startsDaysAgo: 40, endsInDays: -1 },
        { listing: twice, startsDaysAgo: 5, endsInDays: 7 },
        { listing: twice, startsDaysAgo: 5, endsInDays: 21 },
      ]);
      expect(await w.one<{ source_rows: number; imported: number }>(`SELECT * FROM public._import_v1_featured_boosts()`)).toEqual({ source_rows: 5, imported: 2 });
      expect(await boosts(w, ok)).toHaveLength(1); // no start date: it began now
      expect(await boosts(w, sold)).toHaveLength(0);
      expect(await boosts(w, ended)).toHaveLength(0);
      const [t] = await boosts(w, twice);
      expect(Math.round((t!.ends_at!.getTime() - Date.now()) / DAY)).toBe(21);
    }));

  it('a fresh database has no archive and the call is a no-op', () =>
    inWorld(async (w) => {
      await w.asService();
      const exists = (await w.one<{ x: boolean }>(`SELECT to_regclass('archive_v1.v2_handoff_featured_boosts') IS NOT NULL AS x`)).x;
      if (exists) return; // a replica that ran the S2.3 move: the real table is there, and the move above is what is tested
      expect(await w.one(`SELECT * FROM public._import_v1_featured_boosts()`)).toEqual({ source_rows: 0, imported: 0 });
    }));

  it('the imported boost takes a place in the city: new Featured boosts queue around it', () =>
    inWorld(async (w) => {
      await setCfg(w, { featured_slots_per_city: 1 });
      const owner = await w.lister();
      const olds = [await live(w, owner), await live(w, owner), await live(w, owner)];
      await handoff(w, olds.map((listing, i) => ({ listing, startsDaysAgo: 1, endsInDays: 3 + i })));
      await w.one(`SELECT * FROM public._import_v1_featured_boosts()`);
      const fresh = await live(w, owner);
      await stock(w, owner, 'boost_featured', { days: 7 });
      const actor = await w.asUser(owner);
      const applied = await applyBoost(w.tx, actor, { listing_id: fresh, kind: 'featured' });
      expect(applied.status).toBe('scheduled'); // three v1 boosts fill the city (1 x 3)
      const firstEnd = (await boosts(w, olds[0]!))[0]!.ends_at!;
      expect(new Date(applied.starts_at).getTime()).toBe(firstEnd.getTime());
    }));
});
