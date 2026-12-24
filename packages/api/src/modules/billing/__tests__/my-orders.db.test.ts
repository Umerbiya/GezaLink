/** dec-23 4.1: what the member's orders list reads: their own orders, what each is for, and its invoice once confirmed. */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { setFlag } from '../../admin/flag-admin';
import { openBoostOrder } from '../boosts';
import { hasMyOrders, listMyOrdersWithSubjects } from '../orders';

const d = describe.skipIf(!hasDatabase);

async function setup(w: World) {
  await w.asService();
  const admin = await w.asUser(await w.profile('admin'));
  for (const key of ['v2_billing', 'v2_boosts'] as const) await setFlag(w.tx, admin, { key, enabled: true });
  await w.asService();
  const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = 'boost_premium_7d'`);
  await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, 1150)`, p.id);
  await w.rows(`UPDATE catalog_products SET is_active = true WHERE id = $1::uuid`, p.id);
  const owner = await w.lister();
  const listing = await w.listing(owner, { status: 'active', title: 'Two rooms near Bole Medhanialem' });
  return { product: p.id, owner, listing };
}

d('the orders list', () => {
  it('has nothing before a first order, then the order with its listing, then its invoice', () =>
    inWorld(async (w) => {
      const { product, owner, listing } = await setup(w);
      let actor = await w.asUser(owner);
      expect(await hasMyOrders(w.tx, actor)).toBe(false);
      expect(await listMyOrdersWithSubjects(w.tx, actor)).toEqual([]);

      const order = await openBoostOrder(w.tx, actor, { listing_id: listing, product_id: product });
      expect(await hasMyOrders(w.tx, actor)).toBe(true);
      expect(await listMyOrdersWithSubjects(w.tx, actor)).toMatchObject([
        { id: order.id, listing_title: 'Two rooms near Bole Medhanialem', plan_name_en: null, invoice: null },
      ]);

      await w.rows(`SELECT public._move_order($1::uuid, 'payment_submitted'::"OrderStatus") AS moved`, order.id);
      await w.asService();
      const finance = await w.profile('finance');
      await w.asUser(finance);
      await w.rows(`SELECT public._move_order($1::uuid, 'confirmed'::"OrderStatus") AS moved`, order.id);

      await w.asService();
      actor = await w.asUser(owner);
      const [row] = await listMyOrdersWithSubjects(w.tx, actor);
      expect(row!.status).toBe('confirmed');
      expect(row!.invoice?.number).toMatch(/^GZ-INV-/);
    }));

  it("shows nobody else's orders", () =>
    inWorld(async (w) => {
      const { product, owner, listing } = await setup(w);
      await openBoostOrder(w.tx, await w.asUser(owner), { listing_id: listing, product_id: product });
      await w.asService();
      const stranger = await w.asUser(await w.lister());
      expect(await hasMyOrders(w.tx, stranger)).toBe(false);
      expect(await listMyOrdersWithSubjects(w.tx, stranger)).toEqual([]);
    }));
});
