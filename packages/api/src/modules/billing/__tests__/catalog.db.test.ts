/**
 * S4.1: the catalog against a real database, as the real roles (`SET LOCAL ROLE authenticated | anon`, the way `withUser` does).
 * Every test runs in a transaction that is rolled back.
 *
 * Reads the migration's own seed (30 products, none on sale, none priced: decision Q1), so it needs a database built from the
 * migrations, not one an operator has since priced.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { SYSTEM_SETTING_DEFAULTS } from '../../../system-settings';
import { getCatalogAdmin, getPriceSheet, quote, setPrice, setProductActive } from '../catalog';
import { updatePlan } from '../plans';

const d = describe.skipIf(!hasDatabase);

const DAY = 86_400_000;

async function asAnon(w: World): Promise<void> {
  await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
  await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
}

async function productId(w: World, code: string): Promise<string> {
  await w.asService();
  return (await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code)).id;
}

/** A price version inserted as the service role, at an explicit moment (history that the editor cannot write). */
async function version(w: World, product: string, amount: string, at: Date): Promise<string> {
  await w.asService();
  return (await w.one<{ id: string }>(
    `INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, $2::numeric, $3::timestamptz) RETURNING id`,
    product, amount, at,
  )).id;
}

const RENT_RES_30 = 'posting_fee_rent_residential_30d';
const SALE_LAND_90 = 'posting_fee_sale_land_90d';
const PREMIUM_7 = 'boost_premium_7d';

d('the seed', () => {
  it('is the whole price sheet of the spec: 30 products, none on sale, none priced (decision Q1)', () =>
    inWorld(async (w) => {
      const kinds = await w.rows<{ kind: string; n: number; active: number }>(
        `SELECT kind::text, count(*)::int AS n, count(*) FILTER (WHERE is_active)::int AS active FROM catalog_products GROUP BY kind ORDER BY kind`,
      );
      expect(kinds).toEqual([
        { kind: 'boost_featured', n: 3, active: 0 },
        { kind: 'boost_premium', n: 3, active: 0 },
        { kind: 'boost_refresh', n: 3, active: 0 },
        { kind: 'posting_fee', n: 15, active: 0 },
        { kind: 'subscription', n: 6, active: 0 },
      ]);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM catalog_prices`)).n).toBe(0);
    }));

  it('posting fees are rent × residential / commercial and sale × residential / commercial / land, at 30, 60 and 90 days', () =>
    inWorld(async (w) => {
      const rows = await w.rows<{ purpose: string; category: string; days: number[] }>(
        `SELECT purpose::text, category::text, array_agg(duration_days ORDER BY duration_days) AS days
           FROM catalog_products WHERE kind = 'posting_fee' GROUP BY 1, 2 ORDER BY 1, 2`,
      );
      expect(rows).toEqual([
        { purpose: 'rent', category: 'commercial', days: [30, 60, 90] },
        { purpose: 'rent', category: 'residential', days: [30, 60, 90] },
        { purpose: 'sale', category: 'commercial', days: [30, 60, 90] },
        { purpose: 'sale', category: 'land', days: [30, 60, 90] },
        { purpose: 'sale', category: 'residential', days: [30, 60, 90] },
      ]);
    }));

  it('boosts are 7 / 14 / 30 days, refresh packs are 1 / 5 / 10, and every plan is sold monthly and yearly', () =>
    inWorld(async (w) => {
      const days = await w.rows<{ kind: string; d: number[] }>(
        `SELECT kind::text, array_agg(duration_days ORDER BY duration_days) AS d FROM catalog_products WHERE kind IN ('boost_premium', 'boost_featured') GROUP BY 1 ORDER BY 1`,
      );
      expect(days).toEqual([{ kind: 'boost_featured', d: [7, 14, 30] }, { kind: 'boost_premium', d: [7, 14, 30] }]);
      expect((await w.one<{ p: number[] }>(`SELECT array_agg(pack_size ORDER BY pack_size) AS p FROM catalog_products WHERE kind = 'boost_refresh'`)).p).toEqual([1, 5, 10]);
      const subs = await w.rows<{ code: string; periods: string[] }>(
        `SELECT pl.code, array_agg(p.billing_period::text ORDER BY p.billing_period) AS periods
           FROM catalog_products p JOIN plans pl ON pl.id = p.plan_id WHERE p.kind = 'subscription' GROUP BY 1 ORDER BY 1`,
      );
      expect(subs).toEqual([
        { code: 'agency', periods: ['monthly', 'yearly'] },
        { code: 'basic', periods: ['monthly', 'yearly'] },
        { code: 'pro', periods: ['monthly', 'yearly'] },
      ]);
    }));

  it('a product row cannot be half of one thing and half of another, nor twice the same variant', () =>
    inWorld(async (w) => {
      await w.asService();
      const plan = (await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = 'pro'`)).id;
      const bad: Array<[string, string, unknown[]]> = [
        ['a boost carrying a plan', `INSERT INTO catalog_products (code, kind, duration_days, plan_id, name_en, name_am) VALUES ('x_boost_plan', 'boost_premium', 7, $1::uuid, 'x', 'x')`, [plan]],
        ['a posting fee with no purpose', `INSERT INTO catalog_products (code, kind, category, duration_days, name_en, name_am) VALUES ('x_no_purpose', 'posting_fee', 'land', 30, 'x', 'x')`, []],
        ['a subscription with a duration', `INSERT INTO catalog_products (code, kind, plan_id, billing_period, duration_days, name_en, name_am) VALUES ('x_sub_days', 'subscription', $1::uuid, 'monthly', 30, 'x', 'x')`, [plan]],
        ['a refresh pack of zero', `INSERT INTO catalog_products (code, kind, pack_size, name_en, name_am) VALUES ('x_pack0', 'boost_refresh', 0, 'x', 'x')`, []],
        ['a duplicate variant under another code', `INSERT INTO catalog_products (code, kind, duration_days, name_en, name_am) VALUES ('x_dup_premium_7', 'boost_premium', 7, 'x', 'x')`, []],
      ];
      for (const [label, sql, params] of bad) expect(await w.refusal(() => w.rows(sql, ...params)), label).not.toBeNull();
    }));
});

d('price versions are append only', () => {
  it('a new price is a new row; the old one is not touched', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const p = await productId(w, RENT_RES_30);
      const v1 = await version(w, p, '500.00', new Date(Date.now() - 10 * DAY));
      const actor = await w.asUser(admin);

      const v2 = await setPrice(w.tx, actor, { productId: p, amount: '750' });
      expect(v2.amount).toBe('750.00');
      expect(v2.price_id).not.toBe(v1);

      await w.asService();
      const rows = await w.rows<{ id: string; amount: string }>(`SELECT id, amount::text FROM catalog_prices WHERE product_id = $1::uuid ORDER BY effective_from`, p);
      expect(rows).toEqual([{ id: v1, amount: '500.00' }, { id: v2.price_id, amount: '750.00' }]);
    }));

  it('what was in force at an earlier moment never changes: an order line keeps the price it was bought at', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const p = await productId(w, RENT_RES_30);
      const v1 = await version(w, p, '500.00', new Date(Date.now() - 10 * DAY));
      const actor = await w.asUser(admin);
      await setProductActive(w.tx, actor, { productId: p, active: true });

      // "the order": a quote taken now, whose price_id an order line would keep
      const bought = await quote(w.tx, actor, { items: [{ product_id: p, quantity: 1 }] });
      expect(bought.lines[0]).toMatchObject({ price_id: v1, unit_amount: '500.00' });

      // the price then goes up
      const v2 = await setPrice(w.tx, actor, { productId: p, amount: '900.00' });
      const after = await quote(w.tx, actor, { items: [{ product_id: p, quantity: 1 }] });
      expect(after.lines[0]).toMatchObject({ price_id: v2.price_id, unit_amount: '900.00' });

      // the old order's price is still there, byte for byte, and so is the answer for any earlier moment
      await w.asService();
      expect((await w.one<{ amount: string }>(`SELECT amount::text FROM catalog_prices WHERE id = $1::uuid`, bought.lines[0]!.price_id)).amount).toBe('500.00');
      await w.asUser(admin);
      const back = await quote(w.tx, actor, { items: [{ product_id: p, quantity: 1 }], at: new Date(Date.now() - 5 * DAY) });
      expect(back.lines[0]).toMatchObject({ price_id: v1, unit_amount: '500.00' });
    }));

  it('a scheduled price takes effect at its moment and not before; a guest never sees it early', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const p = await productId(w, RENT_RES_30);
      await version(w, p, '500.00', new Date(Date.now() - 10 * DAY));
      const actor = await w.asUser(admin);
      await setProductActive(w.tx, actor, { productId: p, active: true });
      const soon = new Date(Date.now() + 2 * DAY);
      const v2 = await setPrice(w.tx, actor, { productId: p, amount: '650.00', effectiveFrom: soon });

      const now = await quote(w.tx, actor, { items: [{ product_id: p, quantity: 1 }] });
      const later = await quote(w.tx, actor, { items: [{ product_id: p, quantity: 1 }], at: new Date(soon.getTime() + DAY) });
      expect(now.lines[0]!.unit_amount).toBe('500.00');
      expect(later.lines[0]).toMatchObject({ unit_amount: '650.00', price_id: v2.price_id });

      const editor = (await getCatalogAdmin(w.tx, actor)).products.find((x) => x.product_id === p)!;
      expect(editor.current?.amount).toBe('500.00');
      expect(editor.scheduled).toMatchObject({ amount: '650.00', price_id: v2.price_id });
      expect(editor.versions.map((v) => v.amount)).toEqual(['650.00', '500.00']);

      await asAnon(w);
      const seen = await w.rows<{ amount: string }>(`SELECT amount::text FROM catalog_prices WHERE product_id = $1::uuid ORDER BY effective_from`, p);
      expect(seen).toEqual([{ amount: '500.00' }]);
    }));

  it('a price is never updated or deleted, not even by the service role', () =>
    inWorld(async (w) => {
      const p = await productId(w, RENT_RES_30);
      const v = await version(w, p, '500.00', new Date(Date.now() - DAY));
      expect(await w.refusal(() => w.rows(`UPDATE catalog_prices SET amount = 1 WHERE id = $1::uuid`, v))).toContain('price_immutable');
      expect(await w.refusal(() => w.rows(`DELETE FROM catalog_prices WHERE id = $1::uuid`, v))).toContain('price_immutable');
      // S4.2's order_items.price_id now has a FK into catalog_prices, so a bare TRUNCATE is refused by the foreign
      // key itself before the BEFORE TRUNCATE trigger below ever runs; either refusal proves the row cannot be wiped.
      expect(await w.refusal(() => w.rows(`TRUNCATE catalog_prices`))).toMatch(/price_immutable|cannot truncate a table referenced/);
      expect((await w.one<{ amount: string }>(`SELECT amount::text FROM catalog_prices WHERE id = $1::uuid`, v)).amount).toBe('500.00');
    }));

  it('a version must come after every existing one, so history cannot be back-dated', () =>
    inWorld(async (w) => {
      const p = await productId(w, RENT_RES_30);
      const at = new Date(Date.now() - 5 * DAY);
      await version(w, p, '500.00', at);
      const insert = (when: Date) => w.rows(`INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 1, $2::timestamptz)`, p, when);
      expect(await w.refusal(() => insert(new Date(at.getTime() - DAY)))).toContain('price_version_out_of_order');
      expect(await w.refusal(() => insert(at))).toContain('price_version_out_of_order');
      expect(await w.refusal(() => insert(new Date(at.getTime() + 1000)))).toBeNull();
    }));

  it('the editor cannot date a price in the past, repeat the price, or set one that is not money', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const p = await productId(w, RENT_RES_30);
      await version(w, p, '500.00', new Date(Date.now() - 10 * DAY));
      const actor = await w.asUser(admin);
      expect(await w.refusal(() => setPrice(w.tx, actor, { productId: p, amount: '600', effectiveFrom: new Date(Date.now() - 2 * DAY) }))).toBe('invalid_effective_from');
      expect(await w.refusal(() => setPrice(w.tx, actor, { productId: p, amount: '600', effectiveFrom: new Date('nope') }))).toBe('invalid_effective_from');
      expect(await w.refusal(() => setPrice(w.tx, actor, { productId: p, amount: '500.00' }))).toBe('price_unchanged');
      for (const amount of ['-1', '12.345', 'abc', '', '100000000.00', '1,000'])
        expect(await w.refusal(() => setPrice(w.tx, actor, { productId: p, amount })), amount).toBe('invalid_amount');
      expect(await w.refusal(() => setPrice(w.tx, actor, { productId: crypto.randomUUID(), amount: '10' }))).toBe('product_not_found');
      // a free product is a price too
      expect((await setPrice(w.tx, actor, { productId: p, amount: '0' })).amount).toBe('0.00');
    }));
});

d('putting a product on sale', () => {
  it('needs a price in force: a TBD product, and one whose only price is still in the future, stay off', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const p = await productId(w, SALE_LAND_90);
      const actor = await w.asUser(admin);
      expect(await w.refusal(() => setProductActive(w.tx, actor, { productId: p, active: true }))).toContain('price_not_set');
      await setPrice(w.tx, actor, { productId: p, amount: '1000', effectiveFrom: new Date(Date.now() + DAY) });
      expect(await w.refusal(() => setProductActive(w.tx, actor, { productId: p, active: true }))).toContain('price_not_set');
    }));

  it('works once a price is in force, and can be switched off again', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const p = await productId(w, SALE_LAND_90);
      await version(w, p, '1000.00', new Date(Date.now() - DAY));
      const actor = await w.asUser(admin);
      expect(await setProductActive(w.tx, actor, { productId: p, active: true })).toEqual({ product_id: p, is_active: true });
      expect(await setProductActive(w.tx, actor, { productId: p, active: false })).toEqual({ product_id: p, is_active: false });
      expect(await w.refusal(() => setProductActive(w.tx, actor, { productId: crypto.randomUUID(), active: true }))).toBe('product_not_found');
    }));

  it('is the only thing the database lets an editor change on a product, and a product is never deleted', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const p = await productId(w, SALE_LAND_90);
      await w.asUser(admin);
      for (const col of ["name_en = 'x'", "code = 'x'", "kind = 'posting_fee'", 'duration_days = 1', 'sort_order = 1'])
        expect(await w.refusal(() => w.rows(`UPDATE catalog_products SET ${col} WHERE id = $1::uuid`, p)), col).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`DELETE FROM catalog_products WHERE id = $1::uuid`, p))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`INSERT INTO catalog_products (code, kind, pack_size, name_en, name_am) VALUES ('x', 'boost_refresh', 2, 'x', 'x')`))).toContain('permission denied');
    }));
});

d('the public price sheet', () => {
  it('lists only products that are on sale, with the price in force, to a guest', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const a = await productId(w, RENT_RES_30);
      const b = await productId(w, PREMIUM_7);
      await version(w, a, '1150.00', new Date(Date.now() - DAY));
      await version(w, b, '230.00', new Date(Date.now() - DAY));
      const actor = await w.asUser(admin);
      await setProductActive(w.tx, actor, { productId: a, active: true });

      await asAnon(w);
      const sheet = await getPriceSheet(w.tx, null);
      expect(sheet).toMatchObject({ currency: 'ETB', vat_inclusive: true, vat_rate: '0.1500' });
      expect(sheet.items.map((i) => i.code)).toEqual([RENT_RES_30]);
      expect(sheet.items[0]).toMatchObject({ kind: 'posting_fee', purpose: 'rent', category: 'residential', duration_days: 30, amount: '1150.00' });

      await w.asUser(admin);
      await setProductActive(w.tx, actor, { productId: b, active: true });
      await asAnon(w);
      expect((await getPriceSheet(w.tx, null)).items.map((i) => i.code).sort()).toEqual([PREMIUM_7, RENT_RES_30].sort());
    }));

  it('shows the price of an earlier moment when asked, and leaves out a plan product while its plan is not for sale', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const sub = await productId(w, 'subscription_pro_monthly');
      await version(w, sub, '300.00', new Date(Date.now() - 4 * DAY));
      await version(w, sub, '400.00', new Date(Date.now() - 1 * DAY));
      const actor = await w.asUser(admin);
      await setProductActive(w.tx, actor, { productId: sub, active: true });

      await asAnon(w);
      expect((await getPriceSheet(w.tx, null)).items).toEqual([]); // the pro plan is still TBD and off

      await w.asUser(admin);
      const pro = (await w.rows<{ id: string }>(`SELECT id FROM plans WHERE code = 'pro'`))[0];
      void pro;
      await w.asService();
      const planId = (await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = 'pro'`)).id;
      await w.asUser(admin);
      await updatePlan(w.tx, actor, { id: planId, patch: { listing_quota: 10, monthly_boost_credits: { premium: 1, featured: 0, refresh: 2 }, max_listing_duration_days: 90, is_active: true } });

      await asAnon(w);
      const now = await getPriceSheet(w.tx, null);
      expect(now.items).toHaveLength(1);
      expect(now.items[0]).toMatchObject({ code: 'subscription_pro_monthly', plan_code: 'pro', billing_period: 'monthly', amount: '400.00' });
      const earlier = await getPriceSheet(w.tx, null, { at: new Date(Date.now() - 2 * DAY) });
      expect(earlier.items[0]!.amount).toBe('300.00');
    }));
});

d('quote', () => {
  async function shop(w: World) {
    const admin = await w.profile('admin');
    const fee = await productId(w, RENT_RES_30);
    const boost = await productId(w, PREMIUM_7);
    await version(w, fee, '1150.00', new Date(Date.now() - DAY));
    await version(w, boost, '230.00', new Date(Date.now() - DAY));
    const actor = await w.asUser(admin);
    await setProductActive(w.tx, actor, { productId: fee, active: true });
    await setProductActive(w.tx, actor, { productId: boost, active: true });
    return { admin, actor, fee, boost };
  }

  it('prices the lines and takes the VAT out of the total (15 % by default), as a guest', () =>
    inWorld(async (w) => {
      const { fee, boost } = await shop(w);
      await asAnon(w);
      const q = await quote(w.tx, null, { items: [{ product_id: fee, quantity: 1 }, { product_id: boost, quantity: 3 }] });
      expect(q).toMatchObject({ currency: 'ETB', vat_inclusive: true, vat_rate: '0.1500', subtotal: '1600.00', vat_amount: '240.00', total: '1840.00' });
      expect(q.lines.map((l) => [l.code, l.unit_amount, l.quantity, l.line_total])).toEqual([
        [RENT_RES_30, '1150.00', 1, '1150.00'],
        [PREMIUM_7, '230.00', 3, '690.00'],
      ]);
      expect(q.lines.every((l) => l.price_id)).toBe(true);
    }));

  it('merges lines for the same product', () =>
    inWorld(async (w) => {
      const { boost } = await shop(w);
      const q = await quote(w.tx, null, { items: [{ product_id: boost, quantity: 1 }, { product_id: boost, quantity: 2 }] });
      expect(q.lines).toHaveLength(1);
      expect(q.lines[0]).toMatchObject({ quantity: 3, line_total: '690.00' });
      expect(q.total).toBe('690.00');
    }));

  it('the code default of the VAT rate is the column default and what _cfg() answers (decision Q2: 15 %)', () =>
    inWorld(async (w) => {
      const col = await w.one<{ column_default: string }>(
        `SELECT column_default FROM information_schema.columns WHERE table_name = 'system_configuration' AND column_name = 'vat_rate'`,
      );
      expect(Number(col.column_default.replace(/[^0-9.]/g, ''))).toBe(SYSTEM_SETTING_DEFAULTS.vat_rate);
      expect(Number((await w.one<{ v: string }>(`SELECT public._cfg('vat_rate')::text AS v`)).v)).toBe(SYSTEM_SETTING_DEFAULTS.vat_rate);
      expect(await w.refusal(() => w.rows(`SELECT public._cfg('vat')`))).toContain('unknown_setting');
      expect(await w.refusal(() => w.rows(`INSERT INTO system_configuration (id, vat_rate) VALUES (gen_random_uuid()::text, 1.5)`))).toContain('ck_sysconfig_vat_rate');
    }));

  it('uses the VAT rate of the newest system configuration, and 0 % leaves the subtotal equal to the total', () =>
    inWorld(async (w) => {
      const { fee, actor } = await shop(w);
      await w.asService();
      await w.rows(`INSERT INTO system_configuration (id, vat_rate) VALUES (gen_random_uuid()::text, 0.05)`);
      await w.asUser(actor.id);
      const five = await quote(w.tx, null, { items: [{ product_id: fee, quantity: 1 }] });
      expect(five).toMatchObject({ vat_rate: '0.0500', vat_amount: '54.76', subtotal: '1095.24', total: '1150.00' });

      await w.asService();
      // the sheet's `created_at` of a second row in the same transaction ties with the first: make it the newest explicitly
      await w.rows(`INSERT INTO system_configuration (id, vat_rate, created_at) VALUES (gen_random_uuid()::text, 0, now() + interval '1 second')`);
      await w.asUser(actor.id);
      const zero = await quote(w.tx, null, { items: [{ product_id: fee, quantity: 2 }] });
      expect(zero).toMatchObject({ vat_rate: '0.0000', vat_amount: '0.00', subtotal: '2300.00', total: '2300.00' });
    }));

  it('refuses the whole quote when any line cannot be priced', () =>
    inWorld(async (w) => {
      const { fee, actor } = await shop(w);
      const tbd = await productId(w, SALE_LAND_90);
      await w.asUser(actor.id);
      const off = await productId(w, 'boost_featured_7d');
      expect(await w.refusal(() => quote(w.tx, actor, { items: [{ product_id: fee, quantity: 1 }, { product_id: tbd, quantity: 1 }] }))).toBe('product_not_available');
      expect(await w.refusal(() => quote(w.tx, actor, { items: [{ product_id: off, quantity: 1 }] }))).toBe('product_not_available');
      expect(await w.refusal(() => quote(w.tx, actor, { items: [{ product_id: crypto.randomUUID(), quantity: 1 }] }))).toBe('product_not_found');
      // a guest cannot tell "off" from "does not exist"
      await asAnon(w);
      expect(await w.refusal(() => quote(w.tx, null, { items: [{ product_id: tbd, quantity: 1 }] }))).toBe('product_not_found');
    }));

  it('refuses an empty, an oversized, or a badly counted request', () =>
    inWorld(async (w) => {
      const { fee } = await shop(w);
      expect(await w.refusal(() => quote(w.tx, null, { items: [] }))).toBe('empty_quote');
      const many = Array.from({ length: 21 }, () => ({ product_id: fee, quantity: 1 }));
      expect(await w.refusal(() => quote(w.tx, null, { items: many }))).toBe('too_many_items');
      for (const quantity of [0, -1, 1.5, 51, Number.NaN])
        expect(await w.refusal(() => quote(w.tx, null, { items: [{ product_id: fee, quantity }] })), String(quantity)).toBe('invalid_quantity');
      // 30 + 30 of one product adds up past the limit
      expect(await w.refusal(() => quote(w.tx, null, { items: [{ product_id: fee, quantity: 30 }, { product_id: fee, quantity: 30 }] }))).toBe('invalid_quantity');
    }));
});

d('who may read and write the catalog', () => {
  async function staff(w: World) {
    return {
      admin: await w.profile('admin'),
      finance: await w.profile('finance'),
      moderator: await w.profile('moderator'),
      user: await w.profile('user'),
      suspended: await w.profile('admin', { status: 'suspended' }),
    };
  }

  it('writes are Admin only (catalog.manage): Finance, a moderator and a plain user are forbidden, a suspended admin is refused', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      const p = await productId(w, RENT_RES_30);
      await version(w, p, '500.00', new Date(Date.now() - DAY));
      for (const role of ['finance', 'moderator', 'user'] as const) {
        const actor = await w.asUser(who[role]);
        expect(await w.refusal(() => setPrice(w.tx, actor, { productId: p, amount: '600' })), `setPrice ${role}`).toBe('forbidden');
        expect(await w.refusal(() => setProductActive(w.tx, actor, { productId: p, active: true })), `setProductActive ${role}`).toBe('forbidden');
      }
      const sus = await w.asUser(who.suspended);
      expect(await w.refusal(() => setPrice(w.tx, sus, { productId: p, amount: '600' }))).toBe('account_suspended');
      const ok = await w.asUser(who.admin);
      expect((await setPrice(w.tx, ok, { productId: p, amount: '600' })).amount).toBe('600.00');
    }));

  it('the read is Admin and Finance; a moderator and a plain user are forbidden', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      for (const role of ['admin', 'finance'] as const) {
        const actor = await w.asUser(who[role]);
        const sheet = await getCatalogAdmin(w.tx, actor);
        expect(sheet.products, role).toHaveLength(30);
        expect(sheet.vat_rate).toBe('0.1500');
      }
      for (const role of ['moderator', 'user'] as const) {
        const actor = await w.asUser(who[role]);
        expect(await w.refusal(() => getCatalogAdmin(w.tx, actor)), role).toBe('forbidden');
      }
    }));

  it('the editor read carries what the matrix needs: the TBD cells, the dimensions and the plan code', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const sheet = await getCatalogAdmin(w.tx, actor);
      expect(sheet.products.every((p) => p.current === null && p.scheduled === null && p.versions.length === 0 && !p.is_active)).toBe(true);
      const sub = sheet.products.find((p) => p.code === 'subscription_agency_yearly')!;
      expect(sub).toMatchObject({ kind: 'subscription', plan_code: 'agency', billing_period: 'yearly', duration_days: null });
    }));

  it('the database is the second wall: Finance, a moderator, a plain user and a guest cannot write a price or a switch, whatever the service says', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      const p = await productId(w, RENT_RES_30);
      await version(w, p, '500.00', new Date(Date.now() - DAY));
      for (const role of ['finance', 'moderator', 'user'] as const) {
        await w.asUser(who[role]);
        expect(await w.refusal(() => w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, 1)`, p)), `insert ${role}`).toContain('row-level security');
        const changed = await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid RETURNING id`, p);
        expect(changed, `switch ${role}`).toEqual([]);
      }
      await asAnon(w);
      expect(await w.refusal(() => w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, 1)`, p))).toContain('permission denied');
      await w.asUser(who.suspended);
      expect(await w.refusal(() => w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, 1)`, p))).toContain('row-level security');
    }));

  it('a moderator and a user see nothing of the catalog that is not on sale; Finance sees every product and every version', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      const p = await productId(w, RENT_RES_30);
      await version(w, p, '500.00', new Date(Date.now() - DAY));
      const count = async (id: string) => {
        await w.asUser(id);
        return (await w.one<{ p: number; v: number }>(`SELECT (SELECT count(*) FROM catalog_products)::int AS p, (SELECT count(*) FROM catalog_prices)::int AS v`));
      };
      expect(await count(who.moderator)).toEqual({ p: 0, v: 0 });
      expect(await count(who.user)).toEqual({ p: 0, v: 0 });
      expect(await count(who.finance)).toEqual({ p: 30, v: 1 });
      expect(await count(who.admin)).toEqual({ p: 30, v: 1 });
    }));
});

d('audit', () => {
  it('a price, a switch and a no-op each leave exactly the rows they should', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const p = await productId(w, RENT_RES_30);
      await version(w, p, '500.00', new Date(Date.now() - 10 * DAY));
      const actor = await w.asUser(admin);
      const log = async (action: string) => {
        await w.asService();
        const rows = await w.rows<{ actor_id: string | null; old_value: Record<string, unknown> | null; new_value: Record<string, unknown> | null; note: string }>(
          `SELECT actor_id, old_value, new_value, note FROM audit_logs WHERE action = $1 AND entity_id = $2::uuid ORDER BY created_at, id`, action, p,
        );
        await w.asUser(admin);
        return rows;
      };
      await setPrice(w.tx, actor, { productId: p, amount: '750.00' });
      const priced = await log('catalog_price_set');
      expect(priced).toHaveLength(2); // the fixture's version (no actor) and the editor's. One transaction, so no usable row order.
      const edited = priced.find((r) => r.actor_id === admin)!;
      expect(edited).toMatchObject({ actor_id: admin, note: RENT_RES_30 });
      expect(edited.old_value).toMatchObject({ amount: '500.00' });
      expect(edited.new_value).toMatchObject({ amount: '750.00' });
      expect(priced.find((r) => r.actor_id === null)!.old_value).toBeNull();

      await setProductActive(w.tx, actor, { productId: p, active: true });
      await setProductActive(w.tx, actor, { productId: p, active: true }); // no change
      const switched = await log('catalog_product_changed');
      expect(switched).toHaveLength(1);
      expect(switched[0]).toMatchObject({ actor_id: admin, note: RENT_RES_30 });
      expect(switched[0]!.old_value).toMatchObject({ is_active: false });
      expect(switched[0]!.new_value).toMatchObject({ is_active: true });
    }));
});
