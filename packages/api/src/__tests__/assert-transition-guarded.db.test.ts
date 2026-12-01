/**
 * v2 S0.4: `assertTransitionGuarded(tx, table, from, to, rowIn)` (db-harness.ts).
 *
 * Two halves. First, the helper agrees with the real guard on a table that has one (listings: the
 * listing and verification guards are in `enforce` mode since S2.3; the v1 customers guard went with its table
 * in S2.2). Second, the helper must be able to fail: each bad fixture below is a table built inside
 * the rolled-back transaction, and the helper has to throw on it. No fixture survives the test.
 *
 * Needs a database (see db-harness.ts) and `SET LOCAL ROLE postgres`, like the other guard suites.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTransitionGuarded, attempt, baseFixture, closeRolledBackTx, hasDatabase, id, keep, openRolledBackTx, type Tx } from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('assertTransitionGuarded (needs DATABASE_URL)', () => {
  let tx: Tx;
  let fx: Awaited<ReturnType<typeof baseFixture>>;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      fx = await baseFixture(tx);
    });
  });
  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const listingIn = (status: string) =>
    id(
      tx,
      `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at)
       VALUES ('T Listing', 10000, 'apartment', 'rent', $1, $2, $3::"ListingStatus", now()) RETURNING id`,
      [fx.subCity, fx.other, status],
    );
  const verificationIn = (status: string) =>
    id(
      tx,
      `INSERT INTO verifications (profile_id, kind, status) VALUES ($1, 'identity', $2::"VerificationStatus") RETURNING id`,
      [fx.other, status],
    );

  describe('on the real guards', () => {
    const isEdge = async (entity: string, from: string, to: string) =>
      (await tx.query(`SELECT 1 FROM workflow_transitions WHERE entity = $1 AND from_status = $2 AND to_status = $3`, [entity, from, to])).rowCount === 1;

    it('listings (enforce): an edge, and a non-edge the sanctioned write must refuse', async () => {
      expect(await isEdge('listing', 'active', 'paused')).toBe(true);
      expect(await isEdge('listing', 'draft', 'rented')).toBe(false);
      await assertTransitionGuarded(tx, 'listings', 'active', 'paused', listingIn);
      await assertTransitionGuarded(tx, 'listings', 'draft', 'rented', listingIn);
    });

    it('verifications (enforce): submitted -> approved is an edge, submitted -> revoked is not', async () => {
      expect(await isEdge('verification', 'submitted', 'approved')).toBe(true);
      expect(await isEdge('verification', 'submitted', 'revoked')).toBe(false);
      await assertTransitionGuarded(tx, 'verifications', 'submitted', 'approved', verificationIn);
      await assertTransitionGuarded(tx, 'verifications', 'submitted', 'revoked', verificationIn);
    });

    it('throws when the real listings guard is switched off (the proof on a real table)', async () => {
      let thrown: unknown = null;
      await attempt(tx, async () => {
        await tx.query('SET LOCAL ROLE postgres');
        await tx.query('ALTER TABLE listings DISABLE TRIGGER trg_listing_transition_guard');
        await tx.query('SET LOCAL ROLE service_role');
        try {
          await assertTransitionGuarded(tx, 'listings', 'active', 'paused', listingIn);
        } catch (e) {
          thrown = e;
        }
      });
      expect(String(thrown)).toMatch(/DISABLED/);
    });

    it('leaves the caller transaction as it found it (guard mode, rows)', async () => {
      const { rows } = await tx.query(`SELECT count(*)::int AS n FROM listings WHERE title = 'T Listing' AND status = 'paused'`);
      expect(rows[0].n).toBe(0);
    });
  });

  describe('on bad fixtures (the helper must throw)', () => {
    /** A table in the rolled-back transaction with the given trigger body, to stand in for a status table. */
    async function fixtureTable(name: string, setup: string): Promise<void> {
      await tx.query('SET LOCAL ROLE postgres');
      await tx.query(setup.replaceAll('$T', name));
      await tx.query('SET LOCAL ROLE service_role');
    }
    const rowInFor = (name: string) => async (status: string) =>
      id(tx, `INSERT INTO public.${name} (status) VALUES ($1) RETURNING id`, [status]);
    const BASE = `CREATE TABLE public.$T (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text NOT NULL);
                  GRANT ALL ON public.$T TO service_role;`;

    it('throws for a table with no guard trigger at all', async () => {
      await fixtureTable('zz_unguarded', BASE);
      await expect(assertTransitionGuarded(tx, 'zz_unguarded', 'a', 'b', rowInFor('zz_unguarded'))).rejects.toThrow(/no fn_guard_status_transition trigger/);
    });

    it('throws for a guard trigger that is DISABLED', async () => {
      await fixtureTable(
        'zz_disabled',
        `${BASE}
         CREATE TRIGGER trg_zz BEFORE UPDATE OF status ON public.$T FOR EACH ROW
           EXECUTE FUNCTION public.fn_guard_status_transition('listing', 'status');
         ALTER TABLE public.$T DISABLE TRIGGER trg_zz;`,
      );
      await expect(assertTransitionGuarded(tx, 'zz_disabled', 'active', 'closed', rowInFor('zz_disabled'))).rejects.toThrow(/DISABLED/);
    });

    it('throws for a look-alike trigger that lets every write through', async () => {
      await fixtureTable(
        'zz_leaky',
        `${BASE}
         CREATE FUNCTION public.zz_allow_all() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RETURN NEW; END $f$;
         CREATE TRIGGER trg_zz BEFORE UPDATE OF status ON public.$T FOR EACH ROW EXECUTE FUNCTION public.zz_allow_all();`,
      );
      // it is not the guard function, so it is reported as unguarded rather than "passing"
      await expect(assertTransitionGuarded(tx, 'zz_leaky', 'active', 'inactive', rowInFor('zz_leaky'))).rejects.toThrow(/no fn_guard_status_transition trigger/);
    });

    it('throws when the factory builds a row in the wrong status', async () => {
      await fixtureTable(
        'zz_wrongrow',
        `${BASE}
         CREATE TRIGGER trg_zz BEFORE UPDATE OF status ON public.$T FOR EACH ROW
           EXECUTE FUNCTION public.fn_guard_status_transition('listing', 'status');`,
      );
      const lying = async () => id(tx, `INSERT INTO public.zz_wrongrow (status) VALUES ('active') RETURNING id`);
      await expect(assertTransitionGuarded(tx, 'zz_wrongrow', 'closed', 'active', lying)).rejects.toThrow(/returned a row in status 'active'/);
    });

    it('throws when from and to are the same', async () => {
      await expect(assertTransitionGuarded(tx, 'listings', 'active', 'active', listingIn)).rejects.toThrow(/same status/);
    });

    it('passes a correctly guarded look-alike table (the fixtures fail for the stated reason, not by accident)', async () => {
      await fixtureTable(
        'zz_good',
        `${BASE}
         CREATE TRIGGER trg_zz BEFORE UPDATE OF status ON public.$T FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status)
           EXECUTE FUNCTION public.fn_guard_status_transition('listing', 'status');`,
      );
      await assertTransitionGuarded(tx, 'zz_good', 'active', 'closed', rowInFor('zz_good'));
      await assertTransitionGuarded(tx, 'zz_good', 'closed', 'active', rowInFor('zz_good'));
    });
  });
});
