/**
 * Oct-19 plan P2.4 — staff_assignments is the one source for assignment status
 * (migration 20261020140000_staff_assignments).
 *
 *   - every per-role row (and every intake agent) has exactly one staff_assignments row
 *   - writing staff_assignments carries status + block metadata to the legacy per-role columns and
 *     to the profiles.assignment_status mirror; writing a legacy column carries back (no loop)
 *   - new per-role rows get their staff row from the trigger; deleting one removes it
 *   - the SQL resolvers (_assignment_chain, _staff_active) read staff_assignments
 *   - one profile may hold two staff roles (the blocker the plan removes)
 * Every write is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7, attempt, closeRolledBackTx, hasDatabase, id, keep, listing, one, openRolledBackTx, profile, staff, type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('P2.4 staff_assignments (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as { city: string; sub: string; owner: string; subAdmin: string; cityAdmin: string; advisor: string; broker: string };

  const status = async (table: string, profileId: string) =>
    (await one<{ s: string }>(tx, `SELECT assignment_status::text AS s FROM ${table} WHERE id = $1`, [profileId])).s;
  const staffRow = async (profileId: string, role: string) =>
    one<{ status: string; blocked_by_id: string | null; block_reason: string | null; city_id: string | null; sub_city_id: string | null }>(
      tx, `SELECT status::text, blocked_by_id, block_reason, city_id, sub_city_id FROM staff_assignments WHERE profile_id = $1 AND role = $2::"UserRole"`, [profileId, role]);

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regclass('public.staff_assignments') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261020140000_staff_assignments to the replica first');
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.cityAdmin = await staff.cityAdmin(tx, w.city);
      w.advisor = await staff.advisor(tx, w.sub);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  it('every staff profile has exactly one row: counts match the per-role tables + intake agents', async () => {
    const r = await one<{ expected: string; actual: string }>(tx, `
      SELECT ((SELECT count(*) FROM advisor_profiles) + (SELECT count(*) FROM subcity_admin_profiles)
            + (SELECT count(*) FROM city_admin_profiles) + (SELECT count(*) FROM city_finance_profiles)
            + (SELECT count(*) FROM local_broker_profiles) + (SELECT count(*) FROM profiles WHERE role = 'intake_agent'))::text AS expected,
             (SELECT count(*) FROM staff_assignments)::text AS actual`);
    expect(r.actual).toBe(r.expected);
  });

  it('new per-role rows get a staff row with the right city / sub-city', async () => {
    expect(await staffRow(w.advisor, 'advisor')).toMatchObject({ status: 'active', city_id: w.city, sub_city_id: w.sub });
    expect(await staffRow(w.cityAdmin, 'city_admin')).toMatchObject({ city_id: w.city, sub_city_id: null });
    expect(await staffRow(w.broker, 'local_broker')).toMatchObject({ city_id: w.city, sub_city_id: w.sub });
  });

  it('an intake agent profile gets its row from the profiles trigger', async () => {
    const r = await attempt(tx, async () => {
      const intake = await profile(tx, 'intake_agent', 'T Intake');
      expect(await staffRow(intake, 'intake_agent')).toMatchObject({ status: 'active', city_id: null });
    });
    expect(r).toEqual({ ok: true });
  });

  it('block via staff_assignments reaches the legacy column and the profile mirror; unblock reverses it', async () => {
    const r = await attempt(tx, async () => {
      await tx.query(
        `UPDATE staff_assignments SET status = 'blocked', blocked_by_id = $2, blocked_at = now(), block_reason = 'because'
          WHERE profile_id = $1 AND role = 'advisor'`, [w.advisor, w.cityAdmin]);
      expect(await status('advisor_profiles', w.advisor)).toBe('blocked');
      expect(await status('profiles', w.advisor)).toBe('blocked');
      const legacy = await one<{ blocked_by_id: string; block_reason: string }>(tx, `SELECT blocked_by_id, block_reason FROM advisor_profiles WHERE id = $1`, [w.advisor]);
      expect(legacy).toMatchObject({ blocked_by_id: w.cityAdmin, block_reason: 'because' });

      await tx.query(
        `UPDATE staff_assignments SET status = 'active', blocked_by_id = NULL, blocked_at = NULL, block_reason = NULL
          WHERE profile_id = $1 AND role = 'advisor'`, [w.advisor]);
      expect(await status('advisor_profiles', w.advisor)).toBe('active');
      expect(await status('profiles', w.advisor)).toBe('active');
    });
    expect(r).toEqual({ ok: true });
  });

  it('a writer that still touches the legacy column is carried into staff_assignments', async () => {
    const r = await attempt(tx, async () => {
      await tx.query(`UPDATE subcity_admin_profiles SET assignment_status = 'blocked', block_reason = 'legacy' WHERE id = $1`, [w.subAdmin]);
      expect(await staffRow(w.subAdmin, 'subcity_admin')).toMatchObject({ status: 'blocked', block_reason: 'legacy' });
      expect(await status('profiles', w.subAdmin)).toBe('blocked');
    });
    expect(r).toEqual({ ok: true });
  });

  it('a writer that only touches the profiles mirror is carried too', async () => {
    const r = await attempt(tx, async () => {
      await tx.query(`UPDATE profiles SET assignment_status = 'revoked' WHERE id = $1`, [w.broker]);
      expect(await staffRow(w.broker, 'local_broker')).toMatchObject({ status: 'revoked' });
      expect(await status('local_broker_profiles', w.broker)).toBe('revoked');
    });
    expect(r).toEqual({ ok: true });
  });

  it('deleting the per-role row deletes the staff row; a moved sub-city is followed', async () => {
    const r = await attempt(tx, async () => {
      const sub2 = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub 2') RETURNING id`, [w.city]);
      await tx.query(`UPDATE advisor_profiles SET assigned_sub_city_id = $2 WHERE id = $1`, [w.advisor, sub2]);
      expect(await staffRow(w.advisor, 'advisor')).toMatchObject({ sub_city_id: sub2 });
      await tx.query(`DELETE FROM advisor_profiles WHERE id = $1`, [w.advisor]);
      const n = await one<{ n: string }>(tx, `SELECT count(*)::text n FROM staff_assignments WHERE profile_id = $1 AND role = 'advisor'`, [w.advisor]);
      expect(n.n).toBe('0');
    });
    expect(r).toEqual({ ok: true });
  });

  it('the closer cascade reads staff_assignments: blocking the SubCity Admin there falls through to the City Admin', async () => {
    const r = await attempt(tx, async () => {
      const l = await listing(tx, w.sub, w.owner, {});
      const chain = async () =>
        (await tx.query<{ kind: string }>(`SELECT kind FROM _assignment_chain($1)`, [l])).rows.map((x) => x.kind);
      expect(await chain()).toEqual(['subcity_admin']);
      await tx.query(`UPDATE staff_assignments SET status = 'blocked' WHERE profile_id = $1 AND role = 'subcity_admin'`, [w.subAdmin]);
      expect(await chain()).toEqual(['city_admin']);
      // _staff_active is an internal helper (no EXECUTE for service_role); ask as the owner.
      await tx.query('SET LOCAL ROLE postgres');
      expect((await one<{ a: boolean }>(tx, `SELECT _staff_active($1, 'subcity_admin') AS a`, [w.subAdmin])).a).toBe(false);
      await tx.query('SET LOCAL ROLE service_role');
    });
    expect(r).toEqual({ ok: true });
  });

  it('one profile can hold two staff roles (the blocker P2.4 removes)', async () => {
    const r = await attempt(tx, async () => {
      await tx.query(`INSERT INTO staff_assignments (profile_id, role, city_id) VALUES ($1, 'city_finance', $2)`, [w.cityAdmin, w.city]);
      const n = await one<{ n: string }>(tx, `SELECT count(*)::text n FROM staff_assignments WHERE profile_id = $1`, [w.cityAdmin]);
      expect(n.n).toBe('2');
    });
    expect(r).toEqual({ ok: true });
    const dup = await attempt(tx, () =>
      tx.query(`INSERT INTO staff_assignments (profile_id, role) VALUES ($1, 'city_admin')`, [w.cityAdmin]));
    expect(dup).toEqual({ ok: false, error: expect.stringContaining('uq_staff_assignment_profile_role') });
  });
});
