/**
 * S4.3: the migration's data move. S2.3 (rule G1) recorded every listing that was `active` at the cut-over in
 * `archive_v1.v2_handoff_migration_slots`; the S4.3 migration turns each into a `migration` entitlement already consumed by that
 * listing, valid until the listing's grace end (spec monetization §6, decision Q4).
 *
 * A CI database has no `archive_v1`, so the test builds a stand-in handoff table inside the rolled-back transaction and runs the
 * migration's own `DO` block against it (read out of the migration file, not retyped). A database that already has the real
 * archive (the replica, production) is left alone: there the migration ran against the real rows.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld } from '../../../__tests__/module-harness';
import { consumeListingSlot } from '../entitlements';

const d = describe.skipIf(!hasDatabase);
const MIGRATION = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', 'database', 'prisma', 'migrations', '20261203100000_v2_entitlements', 'migration.sql'),
  'utf8',
);
const BLOCK = MIGRATION.slice(MIGRATION.indexOf('DO $move$'), MIGRATION.indexOf('$move$;', MIGRATION.indexOf('DO $move$') + 10) + '$move$;'.length);

d('the migration slots (rule G1 of the S2.3 move)', () => {
  it('turns each handoff row into a consumed migration slot with the listing’s own end, and leaves unusable rows behind', (ctx) =>
    inWorld(async (w) => {
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`); // superuser: archive_v1 is closed to the application roles
      const existing = await w.one<{ r: string | null }>(`SELECT to_regclass('archive_v1.v2_handoff_migration_slots')::text AS r`).catch(() => null);
      if (existing?.r) return ctx.skip();
      expect(BLOCK.startsWith('DO $move$')).toBe(true);

      await w.tx.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS archive_v1`);
      await w.tx.$executeRawUnsafe(
        `CREATE TABLE archive_v1.v2_handoff_migration_slots (listing_id uuid PRIMARY KEY, owner_id uuid NOT NULL, category text NOT NULL, valid_until timestamptz NOT NULL)`,
      );
      await w.asService();
      const owner = await w.lister();
      const res = await w.listing(owner, { status: 'active', type: 'house' });
      const shop = await w.listing(owner, { status: 'active', type: 'commercial' });
      const odd = await w.listing(owner, { status: 'active', type: 'land' });
      const orphanOwner = await w.listing(owner, { status: 'active' });
      const until = new Date(Date.now() + 55 * 86_400_000).toISOString();
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
      const insert = (listing: string, ownerId: string, category: string) =>
        w.rows(`INSERT INTO archive_v1.v2_handoff_migration_slots VALUES ($1::uuid, $2::uuid, $3, $4::timestamptz)`, listing, ownerId, category, until);
      await insert(res, owner, 'residential');
      await insert(shop, owner, 'commercial');
      await insert(odd, owner, 'something_else'); // an unknown category becomes "any", it is not dropped
      await insert(orphanOwner, crypto.randomUUID(), 'land'); // its owner no longer exists
      await insert(crypto.randomUUID(), owner, 'land'); // its listing no longer exists

      await w.tx.$executeRawUnsafe(BLOCK);

      const rows = await w.rows<{ listing: string; category: string | null; status: string; source: string; days: number; until: Date; user_id: string }>(
        `SELECT consumed_by_listing_id AS listing, category::text, status::text, source::text, duration_days AS days, valid_until AS until, user_id
           FROM entitlements WHERE source = 'migration' AND user_id = $1::uuid ORDER BY category NULLS FIRST`, owner);
      expect(rows.map((r) => [r.listing, r.category])).toEqual([[odd, null], [shop, 'commercial'], [res, 'residential']]);
      for (const r of rows) {
        expect(r).toMatchObject({ status: 'consumed', source: 'migration', days: 60, user_id: owner });
        expect(r.until.toISOString()).toBe(until);
      }
      const ledger = await w.one<{ n: number }>(
        `SELECT count(*)::int AS n FROM entitlement_ledger g JOIN entitlements e ON e.id = g.entitlement_id WHERE e.source = 'migration' AND e.user_id = $1::uuid AND g.note = 'v2 migration G1'`, owner);
      expect(ledger.n).toBe(6); // granted + consumed for each of the three

      // running it again adds nothing: one consumed slot per listing
      await w.tx.$executeRawUnsafe(BLOCK);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE source = 'migration' AND user_id = $1::uuid`, owner)).n).toBe(3);
    }));

  it('a migrated listing already holds its slot: renewing it later takes a new one and closes the migration slot', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await w.listing(owner, { status: 'expired' });
      await w.asService();
      const mig = await w.one<{ id: string }>(
        `INSERT INTO entitlements (user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at, valid_until)
         VALUES ($1::uuid, 'listing_slot', 60, 'migration', 'consumed', $2::uuid, now(), now() - interval '1 day') RETURNING id`, owner, lid);
      await w.asUser(owner);
      const slot = await consumeListingSlot(w.tx, { id: lid, owner_id: owner, purpose: 'rent' });
      expect(slot.source).toBe('grant'); // billing is off in a fresh database: a free-window slot
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM entitlements WHERE id = $1::uuid`, mig.id)).status).toBe('expired');
    }));
});
