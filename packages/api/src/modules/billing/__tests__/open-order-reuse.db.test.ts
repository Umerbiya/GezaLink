/**
 * dec-23 4.2 (PAY-01): buying the same thing for the same listing again gives back the order that is still open, not a second one.
 *
 * The first suite is the rule, on the rolled-back harness. The second is the lock: two simultaneous calls on two real connections
 * (`withUser` twice), so it commits its fixtures and removes exactly what it made in `afterAll`, as the connecting superuser with
 * triggers off. The first transaction is held open until the second is waiting on a lock (or has finished), which makes the race
 * happen every run instead of by luck.
 */
import { prisma } from '@Gezalink/database';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadSessionActor } from '../../../core/actor';
import type { Actor } from '../../../core/permissions';
import type { Tx } from '../../../core/tx';
import { hasDatabase, inWorld, World } from '../../../__tests__/module-harness';
import { withUser } from '../../../rpc-core';
import { setFlag } from '../../admin/flag-admin';
import { resetFlagCache } from '../../admin/flags';
import { submitListing } from '../../listings/transitions';
import { openBoostOrder } from '../boosts';
import { openPostingOrder } from '../posting-fee';

const d = describe.skipIf(!hasDatabase);

const FLAGS = ['v2_billing', 'v2_boosts'] as const;
const BOOST = 'boost_premium_7d';
const OTHER_BOOST = 'boost_featured_7d';
const POSTING = 'posting_fee_rent_residential_30d';

async function sell(w: World, code: string): Promise<string> {
  await w.asService();
  const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code);
  await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, 1150)`, p.id);
  await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  return p.id;
}

async function ordersOf(w: World, userId: string): Promise<number> {
  await w.asService();
  return (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM orders WHERE user_id = $1::uuid`, userId)).n;
}

d('openBoostOrder gives back the open order', () => {
  async function setup(w: World) {
    await w.asService();
    const admin = await w.asUser(await w.profile('admin'));
    for (const key of FLAGS) await setFlag(w.tx, admin, { key, enabled: true });
    await w.asService();
    const boost = await sell(w, BOOST);
    const other = await sell(w, OTHER_BOOST);
    const owner = await w.lister();
    const listing = await w.listing(owner, { status: 'active' });
    return { boost, other, owner, listing };
  }
  const buy = async (w: World, owner: string, listing: string, product: string) => {
    const actor = await w.asUser(owner);
    return openBoostOrder(w.tx, actor, { listing_id: listing, product_id: product });
  };

  it('the same listing and product: one order, until it is paid for, cancelled or out of time', () =>
    inWorld(async (w) => {
      const { boost, owner, listing } = await setup(w);
      const first = await buy(w, owner, listing, boost);
      expect((await buy(w, owner, listing, boost)).id).toBe(first.id);
      expect(await ordersOf(w, owner)).toBe(1);

      // past its payment window but not yet swept by the cron: not offered again
      await w.asService();
      await w.rows(`UPDATE orders SET expires_at = now() - interval '1 minute' WHERE id = $1::uuid`, first.id);
      const second = await buy(w, owner, listing, boost);
      expect(second.id).not.toBe(first.id);

      // a cancelled one is finished
      await w.asUser(owner);
      await w.rows(`SELECT public._move_order($1::uuid, 'cancelled'::"OrderStatus") AS moved`, second.id);
      const third = await buy(w, owner, listing, boost);
      expect(third.id).not.toBe(second.id);

      // money may have been sent: a receipt with Finance is still the open order, and so is one Finance turned down
      await w.asUser(owner);
      await w.rows(`SELECT public._move_order($1::uuid, 'payment_submitted'::"OrderStatus") AS moved`, third.id);
      expect((await buy(w, owner, listing, boost)).id).toBe(third.id);
      await w.asService();
      const finance = await w.profile('finance');
      await w.asUser(finance);
      await w.rows(`SELECT public._move_order($1::uuid, 'rejected'::"OrderStatus", 'other') AS moved`, third.id);
      expect((await buy(w, owner, listing, boost)).id).toBe(third.id);
      expect(await ordersOf(w, owner)).toBe(3);
    }));

  it('another product, or another listing, is another order', () =>
    inWorld(async (w) => {
      const { boost, other, owner, listing } = await setup(w);
      await w.asService();
      const listing2 = await w.listing(owner, { status: 'active', title: 'A second flat in Bole' });
      const ids = [
        (await buy(w, owner, listing, boost)).id,
        (await buy(w, owner, listing, other)).id,
        (await buy(w, owner, listing2, boost)).id,
      ];
      expect(new Set(ids).size).toBe(3);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Two connections
// ---------------------------------------------------------------------------------------------------------------------

d('two simultaneous clicks on two connections create one order', () => {
  let admin: Client;
  const made = { profiles: [] as string[], listings: [] as string[], prices: [] as string[], products: [] as string[], cities: [] as string[] };
  let flagsBefore: { key: string; enabled: boolean; audience: string }[] = [];
  let configId: string | null = null;

  const q = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) => (await admin.query<T>(sql, params)).rows;

  async function fixture(status: 'active' | 'draft'): Promise<{ owner: string; listing: string }> {
    const w = new World(prisma as unknown as Tx);
    const owner = await w.lister();
    const listing = await w.listing(owner, { status, photos: 3 });
    made.profiles.push(owner);
    made.listings.push(listing);
    made.cities.push((await w.one<{ city_id: string }>(`SELECT city_id FROM sub_cities WHERE id = $1::uuid`, await w.subCity())).city_id);
    return { owner, listing };
  }

  async function price(code: string): Promise<string> {
    const [p] = await q<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, [code]);
    const [row] = await q<{ id: string }>(`INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 1150, clock_timestamp()) RETURNING id`, [p!.id]);
    await q(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, [p!.id]);
    made.prices.push(row!.id);
    made.products.push(p!.id);
    return p!.id;
  }

  /** Resolves once some other backend of this database is waiting on a lock. */
  async function someoneIsWaiting(): Promise<boolean> {
    const rows = await q(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
    return rows.length > 0;
  }

  /**
   * Runs `call` twice for `owner`, each in its own `withUser` transaction. The first does not commit until the second is waiting on a
   * lock or has already finished.
   */
  async function clickTwice<T>(owner: string, call: (tx: Tx, actor: Actor) => Promise<T>) {
    const run = (after?: () => Promise<void>) =>
      withUser({ id: owner }, async (tx) => {
        const actor = (await loadSessionActor(tx))!;
        const out = await call(tx, actor);
        await after?.();
        return out;
      });
    let second: Promise<PromiseSettledResult<T>> | undefined;
    const first = await run(async () => {
      let done = false;
      second = run().then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      ).finally(() => { done = true; });
      for (let i = 0; i < 60 && !done && !(await someoneIsWaiting()); i++) await new Promise((r) => setTimeout(r, 50));
    });
    return { first, second: await second! };
  }

  const openOrders = (owner: string) => q<{ id: string }>(`SELECT id FROM orders WHERE user_id = $1::uuid`, [owner]);

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    flagsBefore = await q(`SELECT key, enabled, audience::text FROM feature_flags WHERE key = ANY($1)`, [FLAGS]);
    await q(`UPDATE feature_flags SET enabled = true, audience = '{}'::jsonb WHERE key = ANY($1)`, [FLAGS]);
    resetFlagCache();
  });

  afterAll(async () => {
    try {
      await admin.query('BEGIN');
      await admin.query('SET LOCAL session_replication_role = replica');
      const orders = (await q<{ id: string }>(`SELECT id FROM orders WHERE user_id = ANY($1::uuid[])`, [made.profiles])).map((r) => r.id);
      const media = (await q<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = ANY($1::uuid[])`, [made.listings])).map((r) => r.id);
      await q(`DELETE FROM job_outbox WHERE payload ->> 'listing_id' = ANY($1::text[]) OR payload ->> 'order_id' = ANY($2::text[])
                  OR payload ->> 'media_id' = ANY($3::text[])`, [made.listings, orders, media]);
      await q(`DELETE FROM audit_logs WHERE entity_id = ANY($1::uuid[])`, [[...orders, ...made.listings, ...made.profiles, ...made.prices, ...made.products]]);
      await q(`DELETE FROM order_items WHERE order_id = ANY($1::uuid[])`, [orders]);
      await q(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [orders]);
      for (const t of ['listing_media', 'listing_price_history']) await q(`DELETE FROM ${t} WHERE listing_id = ANY($1::uuid[])`, [made.listings]);
      await q(`DELETE FROM property_metadata WHERE id = ANY($1::uuid[])`, [made.listings]);
      await q(`DELETE FROM listings WHERE id = ANY($1::uuid[])`, [made.listings]);
      await q(`DELETE FROM verifications WHERE profile_id = ANY($1::uuid[])`, [made.profiles]);
      await q(`DELETE FROM profiles WHERE id = ANY($1::uuid[])`, [made.profiles]);
      await q(`DELETE FROM sub_cities WHERE city_id = ANY($1::uuid[])`, [made.cities]);
      await q(`DELETE FROM cities WHERE id = ANY($1::uuid[])`, [made.cities]);
      await q(`DELETE FROM catalog_prices WHERE id = ANY($1::uuid[])`, [made.prices]);
      await q(`UPDATE catalog_products SET is_active = false WHERE id = ANY($1::uuid[])`, [made.products]);
      for (const f of flagsBefore) await q(`UPDATE feature_flags SET enabled = $2, audience = $3::jsonb WHERE key = $1`, [f.key, f.enabled, f.audience]);
      if (configId) await q(`DELETE FROM system_configuration WHERE id::text = $1`, [configId]);
      await admin.query('COMMIT');
    } finally {
      resetFlagCache();
      await admin.end();
    }
  });

  it('openBoostOrder', async () => {
    const product = await price(BOOST);
    const { owner, listing } = await fixture('active');
    const { first, second } = await clickTwice(owner, (tx, actor) => openBoostOrder(tx, actor, { listing_id: listing, product_id: product }));
    expect(second).toMatchObject({ status: 'fulfilled', value: { id: first.id } });
    expect(await openOrders(owner)).toEqual([{ id: first.id }]);
  });

  it('openPostingOrder', async () => {
    await price(POSTING);
    const { owner, listing } = await fixture('draft');
    const [facts] = await q<{ category: string; purpose: string }>(`SELECT category::text, purpose::text FROM listings WHERE id = $1::uuid`, [listing]);
    const ref = { id: listing, ...facts } as Parameters<typeof openPostingOrder>[2]['listing'];
    const { first, second } = await clickTwice(owner, (tx, actor) => openPostingOrder(tx, actor, { listing: ref, duration_days: 30, trigger: 'submit' }));
    expect(second).toMatchObject({ status: 'fulfilled', value: { id: first.id } });
    expect(await openOrders(owner)).toEqual([{ id: first.id }]);
  });

  it('submitListing with billing enforced: the second click is refused and leaves no order behind', async () => {
    const [config] = await q<{ id: string }>(`INSERT INTO system_configuration (id, billing_enforce) VALUES (gen_random_uuid(), true) RETURNING id`);
    configId = config!.id;
    const { owner, listing } = await fixture('draft');
    const { first, second } = await clickTwice(owner, (tx, actor) => submitListing(tx, actor, { id: listing, duration_days: 30 }));
    expect(first.status).toBe('pending_payment');
    expect(second.status).toBe('rejected');
    expect(await openOrders(owner)).toEqual([{ id: first.order!.id }]);
  });
});
