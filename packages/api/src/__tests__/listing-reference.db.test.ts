/**
 * Property references (migration 20261231140000, docs/architecture/listing-reference.md): the database gives every listing one on
 * every way of inserting it, nobody changes it, and it is never reused. Everything runs in rolled-back transactions.
 */
import { parseListingReference } from '@Gezalink/core-sdk/listing-reference';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { listMyListings } from '../modules/listings';
import { buildWhere } from '../public/search';
import { connectServiceRole, hasDatabase } from './db-harness';
import { inWorld, type World } from './module-harness';

const INSERT = `INSERT INTO public.listings (title, price, property_type, purpose, sub_city_id, owner_id, updated_at, created_at, reference_number)
  VALUES ('reference fixture', 1000, 'apartment', 'rent', gen_random_uuid(), gen_random_uuid(), now(), $1::timestamptz, $2)
  RETURNING id::text AS id, reference_number`;

/** A row without its foreign keys: only the reference is under test. `replica` mode is left before the insert unless asked. */
async function insert(w: World, createdAt = '2026-06-01T12:00:00Z', sent: string | null = null) {
  await w.rows(`ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS fk_listings_owner, DROP CONSTRAINT IF EXISTS listings_sub_city_id_fkey`);
  return w.one<{ id: string; reference_number: string }>(INSERT, createdAt, sent);
}
const asSuperuser = (w: World) => w.rows(`SET LOCAL ROLE NONE`);
const seq = (ref: string) => Number(ref.split('-')[2]);

describe.skipIf(!hasDatabase)('listing references (database)', () => {
  it('gives each new listing the next number, in the canonical form, ignoring what the writer sends', () =>
    inWorld(async (w) => {
      await asSuperuser(w);
      const a = await insert(w);
      const b = await insert(w, '2026-06-01T12:00:00Z', 'GZ-1999-000001');
      expect(a.reference_number).toMatch(/^GZ-2026-\d{6,}$/);
      expect(parseListingReference(a.reference_number)).toBe(a.reference_number);
      expect(b.reference_number).toMatch(/^GZ-2026-/);
      expect(seq(b.reference_number)).toBeGreaterThan(seq(a.reference_number));
    }));

  it('takes the year from the creation date in Addis Ababa and never truncates a long number', () =>
    inWorld(async (w) => {
      await asSuperuser(w);
      expect((await insert(w, '2026-12-31T21:30:00Z')).reference_number).toMatch(/^GZ-2027-/);
      expect(await w.one(`SELECT public._format_listing_reference('2026-01-02Z', 1234567) AS r`)).toEqual({ r: 'GZ-2026-1234567' });
    }));

  it('is immutable for every role, and survives an edit', () =>
    inWorld(async (w) => {
      await asSuperuser(w);
      const a = await insert(w);
      await w.rows(`UPDATE public.listings SET title = 'renamed' WHERE id = $1::uuid`, a.id);
      expect(await w.one(`SELECT reference_number FROM public.listings WHERE id = $1::uuid`, a.id)).toEqual({ reference_number: a.reference_number });
      for (const role of ['NONE', 'service_role']) {
        await w.rows(`SAVEPOINT s`);
        await w.rows(`SET LOCAL ROLE ${role}`);
        await expect(w.rows(`UPDATE public.listings SET reference_number = 'GZ-2026-999999' WHERE id = $1::uuid`, a.id)).rejects.toThrow(/reference_immutable/);
        await w.rows(`ROLLBACK TO SAVEPOINT s`);
      }
    }));

  it('never reuses the number of a deleted listing', () =>
    inWorld(async (w) => {
      await asSuperuser(w);
      const a = await insert(w);
      await w.rows(`DELETE FROM public.listings WHERE id = $1::uuid`, a.id);
      expect(seq((await insert(w)).reference_number)).toBeGreaterThan(seq(a.reference_number));
    }));

  it('keeps a reference copied in replica mode, and gives one to a row copied without', () =>
    inWorld(async (w) => {
      await asSuperuser(w);
      await w.rows(`SET LOCAL session_replication_role = replica`);
      expect((await insert(w, '2026-06-01T12:00:00Z', 'GZ-2025-000007')).reference_number).toBe('GZ-2025-000007');
      expect((await insert(w)).reference_number).toMatch(/^GZ-2026-/);
    }));

  it('public search turns a typed reference into an exact lookup of a discoverable listing, ignoring other filters', () => {
    const where = buildWhere({ q: 'gz2026000125', purpose: 'sale', min_price: 5 });
    expect(where).toMatchObject({ reference_number: 'GZ-2026-000125', status: expect.anything(), deleted_at: null });
    expect(where.purpose).toBeUndefined();
    expect(where.price).toBeUndefined();
  });

  it('a lister finds their own listing by a typed or partial reference, in any status, and nobody else does', () =>
    inWorld(async (w) => {
      await w.asService();
      const owner = await w.lister();
      const other = await w.lister();
      const draft = await w.listing(owner, { status: 'draft', title: 'Mine' });
      await w.listing(owner, { status: 'draft', title: 'Also mine' });
      const { r } = await w.one<{ r: string }>(`SELECT reference_number AS r FROM public.listings WHERE id = $1::uuid`, draft);
      const find = async (who: string, q: string) => (await listMyListings(w.tx, await w.asUser(who), { q, limit: 10, offset: 0 })).items.map((i) => i.id);
      expect(await find(owner, r.toLowerCase().replace(/-/g, ''))).toEqual([draft]);
      expect(await find(owner, r.slice(-6))).toEqual([draft]);
      expect(await find(other, r)).toEqual([]);
    }));

  it('two listings inserted at once on two connections get different numbers, and neither waits for the other', async () => {
    const [a, b] = await Promise.all([connectServiceRole(), connectServiceRole()]);
    try {
      const refs: string[] = [];
      for (const c of [a, b]) {
        await c.query('BEGIN');
        await c.query('SET LOCAL ROLE NONE');
        await c.query('SET LOCAL lock_timeout = 2000');
        // No constraint is altered here (that would lock the table): a temporary copy takes the same trigger function.
        await c.query('CREATE TEMP TABLE l (created_at timestamptz, reference_number text) ON COMMIT DROP');
        await c.query('CREATE TRIGGER t BEFORE INSERT ON l FOR EACH ROW EXECUTE FUNCTION public.fn_listings_assign_reference()');
        refs.push((await c.query<{ reference_number: string }>('INSERT INTO l (created_at) VALUES (now()) RETURNING reference_number')).rows[0]!.reference_number);
      }
      expect(refs[0]).not.toBe(refs[1]);
    } finally {
      for (const c of [a, b]) {
        await c.query('ROLLBACK').catch(() => {});
        await c.end();
      }
    }
  });
});
