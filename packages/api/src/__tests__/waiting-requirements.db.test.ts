/**
 * Oct-19 plan P3.5 — requirements waiting for an advisor are picked up
 * (migration 20261021150000_assign_waiting_requirements).
 *
 *   - qualified (qualifying + qualified_at) with no advisor in the system: nothing is assigned and
 *     the requirement stays waiting
 *   - an advisor is provisioned in the sub-city: the same call assigns them (initial_assignment
 *     history row) and activates the requirement, oldest first
 *   - one requirement the SQL cannot activate (no purpose) is skipped with its reason; the rest of
 *     the batch still lands
 *   - a requirement that was never qualified, or already has an advisor, is left alone
 * Every write is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7, attempt, closeRolledBackTx, hasDatabase, id, keep, one, openRolledBackTx, staff, type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('P3.5 waiting requirements (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as { city: string; sub: string };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public._assign_waiting_requirements') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261021150000_assign_waiting_requirements to the replica first');
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
    });
  });
  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const waiting = async (opts: { purpose?: string | null; qualified?: boolean; advisor?: string | null } = {}) => {
    const customer = await id(tx, `INSERT INTO customers (full_name) VALUES ('T Customer') RETURNING id`);
    return id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, qualified_at, current_advisor_id)
       VALUES ($1, $2, $3, 'qualifying', $4::"ListingPurpose", ${opts.qualified === false ? 'NULL' : 'now()'}, $5) RETURNING id`,
      [customer, w.city, w.sub, opts.purpose === undefined ? 'rent' : opts.purpose, opts.advisor ?? null],
    );
  };
  const state = (req: string) =>
    one<{ status: string; adv: string | null }>(tx, `SELECT status::text AS status, current_advisor_id AS adv FROM property_requirements WHERE id = $1`, [req]);
  const run = async (sub: string | null) =>
    (await one<{ r: { waiting: number; assigned: number; skipped: { requirement_id: string; reason: string }[] } }>(
      tx, `SELECT _assign_waiting_requirements($1::uuid) AS r`, [sub],
    )).r;

  it('stays waiting with no advisor, then is assigned and activated when one is provisioned', async () => {
    const r = await attempt(tx, async () => {
      // No advisor anywhere: block every existing one inside this rolled-back transaction.
      await tx.query(`UPDATE staff_assignments SET status = 'blocked' WHERE role = 'advisor'`);
      const req = await waiting();
      expect(await run(w.sub)).toMatchObject({ assigned: 0 });
      expect(await state(req)).toEqual({ status: 'qualifying', adv: null });

      const advisor = await staff.advisor(tx, w.sub);
      const result = await run(w.sub);
      expect(result.assigned).toBeGreaterThanOrEqual(1);
      expect(await state(req)).toEqual({ status: 'active', adv: advisor });
      expect(
        (await one<{ reason: string; to_advisor_id: string }>(tx, `SELECT reason::text AS reason, to_advisor_id FROM requirement_advisor_events WHERE requirement_id = $1`, [req])),
      ).toEqual({ reason: 'initial_assignment', to_advisor_id: advisor });
      // Idempotent: nothing left to do.
      expect(await run(w.sub)).toMatchObject({ waiting: 0, assigned: 0 });
    });
    expect(r).toEqual({ ok: true });
  });

  it('skips a requirement it cannot activate, lands the rest, and leaves unqualified or owned ones alone', async () => {
    const r = await attempt(tx, async () => {
      await tx.query(`UPDATE staff_assignments SET status = 'blocked' WHERE role = 'advisor'`);
      const advisor = await staff.advisor(tx, w.sub);
      const noPurpose = await waiting({ purpose: null });
      const good = await waiting();
      const unqualified = await waiting({ qualified: false });
      const owned = await waiting({ advisor });
      const result = await run(null);
      expect(result.skipped.map((s) => s.requirement_id)).toEqual([noPurpose]);
      expect(result.skipped[0].reason).toBe('purpose_required');
      expect((await state(good)).status).toBe('active');
      expect(await state(noPurpose)).toEqual({ status: 'qualifying', adv: null });
      expect(await state(unqualified)).toEqual({ status: 'qualifying', adv: null });
      expect((await state(owned)).status).toBe('qualifying');
    });
    expect(r).toEqual({ ok: true });
  });
});
