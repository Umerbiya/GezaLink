/**
 * S7.1 security review, the database half (migration `20261214100000_v2_security_review`).
 *
 * 1. The money tables keep no UPDATE / DELETE / TRUNCATE grant for any application role (the doors are SECURITY DEFINER and run as the
 *    owner); the invoice PDF job keeps a column grant for the three PDF columns only.
 * 2. `report_listing` gives `listing.report` to its matrix cell: a seeker or a guest on a listing the public can see; never the listing's
 *    own lister, staff or a suspended account, and a hidden listing answers like a missing one.
 */

import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from './module-harness';

const MONEY_TABLES = [
  'orders', 'order_items', 'payments', 'payment_receipts', 'invoices', 'invoice_counters', 'entitlements', 'entitlement_ledger',
  'subscriptions', 'subscription_payments', 'listing_boosts', 'catalog_prices', 'contact_reveals',
];
const APP_ROLES = ['anon', 'authenticated', 'service_role', 'PUBLIC'];

const report = (w: World, listing: string) => w.rows(`SELECT public.report_listing($1::uuid, ARRAY['wrong_price'], NULL) AS id`, listing);

describe.skipIf(!hasDatabase)('S7.1: money grants and report_listing (database)', () => {
  it('no application role may UPDATE, DELETE or TRUNCATE a money table', () =>
    inWorld(async (w) => {
      const table = await w.rows<{ t: string; g: string; p: string }>(
        `SELECT table_name AS t, grantee AS g, privilege_type AS p FROM information_schema.role_table_grants
          WHERE table_schema = 'public' AND table_name = ANY($1::text[]) AND grantee = ANY($2::text[])
            AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')`,
        MONEY_TABLES, APP_ROLES,
      );
      expect(table).toEqual([]);
      const columns = await w.rows<{ t: string; g: string; c: string }>(
        `SELECT table_name AS t, grantee AS g, column_name AS c FROM information_schema.column_privileges
          WHERE table_schema = 'public' AND table_name = ANY($1::text[]) AND grantee = ANY($2::text[]) AND privilege_type = 'UPDATE'
          ORDER BY 1, 2, 3`,
        MONEY_TABLES, APP_ROLES,
      );
      expect(columns).toEqual([
        { t: 'invoices', g: 'service_role', c: 'pdf_key_am' },
        { t: 'invoices', g: 'service_role', c: 'pdf_key_en' },
        { t: 'invoices', g: 'service_role', c: 'pdf_rendered_at' },
      ]);
    }));

  it('service_role, the role every pooled connection starts as, cannot rewrite an order or delete a payment', () =>
    inWorld(async (w) => {
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      expect(await w.refusal(() => w.rows(`UPDATE public.orders SET total = 1`))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`DELETE FROM public.payments`))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`UPDATE public.invoices SET total = 1`))).toContain('permission denied');
    }));

  it('report_listing: a seeker and a guest may report a live listing', () =>
    inWorld(async (w) => {
      const lister = await w.lister();
      const seeker = await w.lister();
      const listing = await w.listing(lister, { status: 'active' });
      await w.asUser(seeker);
      expect((await report(w, listing))[0]).toHaveProperty('id');
      await w.asService();
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      expect((await report(w, listing))[0]).toHaveProperty('id');
    }));

  it('report_listing: the lister of the listing, staff and a suspended account are refused', () =>
    inWorld(async (w) => {
      const lister = await w.lister();
      const moderator = await w.profile('moderator');
      const suspended = await w.profile('user', { status: 'suspended' });
      const listing = await w.listing(lister, { status: 'active' });
      await w.asUser(lister);
      expect(await w.refusal(() => report(w, listing))).toContain('forbidden');
      await w.asService();
      await w.asUser(moderator);
      expect(await w.refusal(() => report(w, listing))).toContain('forbidden');
      await w.asService();
      await w.asUser(suspended);
      expect(await w.refusal(() => report(w, listing))).toContain('account_suspended');
    }));

  it('report_listing: a listing the public cannot see answers not_found, like an id that does not exist', () =>
    inWorld(async (w) => {
      const lister = await w.lister();
      const seeker = await w.lister();
      const draft = await w.listing(lister, { status: 'draft' });
      const removed = await w.listing(lister, { status: 'removed' });
      await w.asUser(seeker);
      expect(await w.refusal(() => report(w, draft))).toContain('not_found');
      expect(await w.refusal(() => report(w, removed))).toContain('not_found');
      expect(await w.refusal(() => report(w, '00000000-0000-4000-8000-000000000000'))).toContain('not_found');
    }));
});
