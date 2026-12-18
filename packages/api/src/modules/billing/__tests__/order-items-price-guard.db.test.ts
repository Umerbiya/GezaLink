/**
 * dec-13 R6.1 (AUD-019, security review S7.1 A1): the trigger `fn_order_items_price_matches` refuses an `order_items` row whose
 * price is not the catalog price in force at the order's `created_at`, whoever writes it.
 *
 * Needs `DATABASE_URL` pointed at a database built from the migrations (the S4.1 seed: 30 products, none priced).
 *
 * `now()` is frozen for the whole transaction, so "in force at the order's `created_at`" is exercised with prices dated in the past
 * and orders whose `created_at` is stated, never with sleeps.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { checkout } from '../orders';
import { REFERENCE_ALPHABET } from '../reference';

// dec-8 M6: the seeded flags are off; these tests are about the database guard behind the billing gate.
vi.mock('../../admin/flags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../admin/flags')>()),
  isEnabled: async () => true,
}));

const d = describe.skipIf(!hasDatabase);
const CODE = 'posting_fee_rent_residential_30d';
const OTHER_KIND_CODE = 'boost_premium_7d';

interface Fixture {
  buyer: string;
  product: string;
  kind: string;
  /** The version in force now (1,150.00), started two days ago, and the one it superseded (900.00), started four days ago. */
  current: string;
  old: string;
}

async function fixture(w: World): Promise<Fixture> {
  await w.asService();
  const buyer = await w.profile('user');
  const p = await w.one<{ id: string; kind: string }>(`SELECT id, kind::text FROM catalog_products WHERE code = $1`, CODE);
  const old = await w.one<{ id: string }>(
    `INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 900, now() - interval '4 days') RETURNING id`, p.id);
  const current = await w.one<{ id: string }>(
    `INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 1150, now() - interval '2 days') RETURNING id`, p.id);
  return { buyer, product: p.id, kind: p.kind, current: current.id, old: old.id };
}

/** `w.refusal` returns the driver's message, which carries the raised code. */
const MISMATCH = /price_mismatch/;
const REF = (n: number) => `ZZZZ${REFERENCE_ALPHABET[Math.floor(n / REFERENCE_ALPHABET.length) % REFERENCE_ALPHABET.length]}${REFERENCE_ALPHABET[n % REFERENCE_ALPHABET.length]}`;
let refs = 0;

/** An order as the buyer would insert it (the `authenticated` column grant), `createdAt` an SQL expression. */
async function buyersOrder(w: World, f: Fixture, createdAt = 'now()'): Promise<string> {
  await w.asUser(f.buyer);
  const o = await w.one<{ id: string }>(
    `INSERT INTO orders (user_id, reference, subtotal, vat_amount, total, expires_at, created_at)
     VALUES ($1::uuid, $2, 1000, 150, 1150, now() + interval '3 days', ${createdAt}) RETURNING id`, f.buyer, REF(++refs));
  return o.id;
}

const item = (w: World, order: string, price: string, kind: string, quantity: number, amount: string | number) =>
  w.rows(
    `INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount) VALUES ($1::uuid, $2::uuid, $3::"CatalogProductKind", $4::int, $5::numeric)`,
    order, price, kind, quantity, amount);

d('order_items price guard (R6.1, A1)', () => {
  it('a forged amount inserted as authenticated is refused, and nothing is written', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      const order = await buyersOrder(w, f);
      expect(await w.refusal(() => item(w, order, f.current, f.kind, 1, '1.00'))).toMatch(MISMATCH);
      expect(await w.refusal(() => item(w, order, f.current, f.kind, 1, '1149.99'))).toMatch(MISMATCH);
      expect(await w.refusal(() => item(w, order, f.current, f.kind, 1, '1150.01'))).toMatch(MISMATCH);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM order_items WHERE order_id = $1::uuid`, order)).n).toBe(0);
    }));

  it('the exact catalog amount passes, at quantity 1 and above', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      const order = await buyersOrder(w, f);
      await item(w, order, f.current, f.kind, 1, '1150.00');
      await item(w, order, f.current, f.kind, 3, 1150);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM order_items WHERE order_id = $1::uuid`, order)).n).toBe(2);
    }));

  it('a quantity of zero or below is refused, before the table CHECK', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      const order = await buyersOrder(w, f);
      expect(await w.refusal(() => item(w, order, f.current, f.kind, 0, '1150.00'))).toMatch(MISMATCH);
      expect(await w.refusal(() => item(w, order, f.current, f.kind, -2, '1150.00'))).toMatch(MISMATCH);
    }));

  it('a price that does not exist, or whose product is another kind, is refused', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      const order = await buyersOrder(w, f);
      expect(await w.refusal(() => item(w, order, '00000000-0000-4000-8000-000000000000', f.kind, 1, '1150.00'))).toMatch(MISMATCH);
      expect(await w.refusal(() => item(w, order, f.current, 'boost_premium', 1, '1150.00'))).toMatch(MISMATCH);
      expect(OTHER_KIND_CODE).not.toBe(CODE);
    }));

  it('another product\'s price cannot be used for this line: the kind and the amount both have to be the price\'s', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      await w.asService();
      const other = await w.one<{ id: string; kind: string }>(`SELECT id, kind::text FROM catalog_products WHERE code = $1`, OTHER_KIND_CODE);
      const cheap = await w.one<{ id: string }>(
        `INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 50, now() - interval '1 day') RETURNING id`, other.id);
      const order = await buyersOrder(w, f);
      // the cheap boost price is real, but a posting-fee line cannot borrow it
      expect(await w.refusal(() => item(w, order, cheap.id, f.kind, 1, '50.00'))).toMatch(MISMATCH);
      // used as what it is, it passes
      await item(w, order, cheap.id, other.kind, 1, '50.00');
    }));

  it('a superseded version is refused: the price in force at the order\'s created_at is the newest one that had started', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      const order = await buyersOrder(w, f);
      expect(await w.refusal(() => item(w, order, f.old, f.kind, 1, '900.00'))).toMatch(MISMATCH);
      await item(w, order, f.current, f.kind, 1, '1150.00');
    }));

  it('a price that has not started at the order\'s created_at is refused', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      await w.asService();
      const later = await w.one<{ id: string }>(
        `INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 100, now() + interval '1 day') RETURNING id`, f.product);
      const order = await buyersOrder(w, f);
      expect(await w.refusal(() => item(w, order, later.id, f.kind, 1, '100.00'))).toMatch(MISMATCH);
    }));

  it('a back-dated or future-dated order cannot reach another price: created_at must be recent', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      // 3 days ago the 900.00 version was in force: a buyer who stamps the order that way would buy at the old price
      const backdated = await buyersOrder(w, f, `now() - interval '3 days'`);
      expect(await w.refusal(() => item(w, backdated, f.old, f.kind, 1, '900.00'))).toMatch(MISMATCH);
      expect(await w.refusal(() => item(w, backdated, f.current, f.kind, 1, '1150.00'))).toMatch(MISMATCH);
      // a future-dated order would reach a price that is not in force yet
      await w.asService();
      const later = await w.one<{ id: string }>(
        `INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 100, now() + interval '1 day') RETURNING id`, f.product);
      const future = await buyersOrder(w, f, `now() + interval '2 days'`);
      expect(await w.refusal(() => item(w, future, later.id, f.kind, 1, '100.00'))).toMatch(MISMATCH);
      // inside the window it is fine (the order was written a few minutes before its lines)
      const recent = await buyersOrder(w, f, `now() - interval '5 minutes'`);
      await item(w, recent, f.current, f.kind, 1, '1150.00');
    }));

  it('no role is exempt: service_role and the connecting superuser are refused a forged amount too', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      await w.asService();
      const order = (
        await w.one<{ id: string }>(
          `INSERT INTO orders (user_id, reference, subtotal, vat_amount, total, expires_at) VALUES ($1::uuid, $2, 1, 0, 1, now() + interval '3 days') RETURNING id`,
          f.buyer, REF(++refs))
      ).id;
      expect(await w.refusal(() => item(w, order, f.current, f.kind, 1, '1.00'))).toMatch(MISMATCH);
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      expect(await w.refusal(() => item(w, order, f.current, f.kind, 1, '1.00'))).toMatch(MISMATCH);
    }));

  it('another buyer\'s order still cannot be written to (row security is unchanged), and the guard adds no read of it', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      const order = await buyersOrder(w, f);
      await w.asService();
      const stranger = await w.profile('user');
      await w.asUser(stranger);
      const msg = await w.refusal(() => item(w, order, f.current, f.kind, 1, '1150.00'));
      expect(msg).not.toBeNull();
      expect(msg).not.toMatch(MISMATCH); // a row-security refusal, not the guard's code
    }));

  it('the real path passes: checkout quotes at the newest version and the line is accepted', () =>
    inWorld(async (w) => {
      const f = await fixture(w);
      await w.asService();
      await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, f.product);
      const actor = await w.asUser(f.buyer);
      const order = await checkout(w.tx, actor, { items: [{ product_id: f.product, quantity: 2 }] });
      expect(order.items).toHaveLength(1);
      expect(order.items[0]!.price_id).toBe(f.current);
      expect(order.items[0]!.unit_amount).toBe('1150.00');
      expect(order.total).toBe('2300.00');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The map of insert paths (R6.1 step 1), kept true by a scan: every writer of `order_items` in application code is `checkout`
// ---------------------------------------------------------------------------------------------------------------------

describe('every application insert into order_items goes through checkout (R6.1 step 1)', () => {
  const root = resolve(import.meta.dirname, '../../..'); // packages/api/src

  function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name === '__tests__' || name === 'node_modules') continue;
        sourceFiles(p, out);
      } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
    }
    return out;
  }

  it('only modules/billing/orders.ts inserts a row, and it sets price_id and unit_amount from the quote', () => {
    const writers = sourceFiles(root).filter((f) => /(INSERT\s+INTO\s+(public\.)?order_items|orderItem\.(create|createMany|upsert))/i.test(readFileSync(f, 'utf8')));
    expect(writers.map((f) => relative(root, f))).toEqual(['modules/billing/orders.ts']);
    const src = readFileSync(join(root, 'modules/billing/orders.ts'), 'utf8');
    expect(src).toMatch(/INSERT INTO public\.order_items \(order_id, price_id, product_kind, quantity, unit_amount/);
    expect(src).toContain('q.price_id, q.kind, quantity, q.unit_amount');
  });

  it('the posting fee, the boost order and the three plan purchases all open their order through checkout', () => {
    const calls = (file: string) => (readFileSync(join(root, 'modules/billing', file), 'utf8').match(/\bcheckout\(tx, actor,/g) ?? []).length;
    expect(calls('posting-fee.ts')).toBe(1);
    expect(calls('boosts.ts')).toBe(1);
    expect(calls('subscriptions.ts')).toBe(3); // start, renew, upgrade
  });
});
