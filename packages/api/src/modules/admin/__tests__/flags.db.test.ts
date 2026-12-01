/**
 * v2 S0.2: the `feature_flags` migration (20261130110000) against a real database. Needs DATABASE_URL;
 * every write is rolled back. Pins what the unit tests cannot: the seed set matches `FLAG_KEYS`, the audit
 * trigger fires on a real change and not on a no-op, and `anon` / `authenticated` reach flags only through
 * the SECURITY DEFINER functions.
 */
import { FLAG_KEYS } from '@Gezalink/core-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { actAs, attempt, connectServiceRole, hasDatabase, one, type Tx } from '../../../__tests__/db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('S0.2 feature_flags (needs DATABASE_URL)', () => {
  let tx: Tx;

  beforeAll(async () => {
    tx = await connectServiceRole();
    await tx.query('BEGIN');
  });
  afterAll(async () => {
    try {
      await tx?.query('ROLLBACK');
    } finally {
      await tx?.end();
    }
  });

  const auditRows = (key: string) =>
    tx.query<{ old_value: { enabled: boolean } | null; new_value: { enabled: boolean } | null }>(
      `SELECT old_value, new_value FROM audit_logs
        WHERE entity_type = 'feature_flag' AND note = $1 ORDER BY created_at, id`,
      [key],
    );

  it('seeds exactly the flags the TypeScript list names', async () => {
    const { rows } = await tx.query<{ key: string }>(`SELECT key FROM feature_flags ORDER BY key`);
    expect(rows.map((r) => r.key)).toEqual([...FLAG_KEYS].sort());
  });

  it('list_feature_flags() returns the same rows as the table', async () => {
    const { n } = await one<{ n: number }>(tx, `SELECT jsonb_array_length(list_feature_flags())::int AS n`);
    expect(n).toBe(FLAG_KEYS.length);
  });

  it('a toggle writes one audit row with before and after; a no-op write writes none', async () => {
    const key = 'v2_offers';
    const before = (await auditRows(key)).rows.length;
    const was = (await one<{ enabled: boolean }>(tx, `SELECT enabled FROM feature_flags WHERE key = $1`, [key])).enabled;

    await tx.query(`UPDATE feature_flags SET enabled = $2 WHERE key = $1`, [key, !was]);
    await tx.query(`UPDATE feature_flags SET enabled = $2 WHERE key = $1`, [key, !was]); // no-op

    const rows = (await auditRows(key)).rows;
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)?.old_value?.enabled).toBe(was);
    expect(rows.at(-1)?.new_value?.enabled).toBe(!was);
  });

  it('stamps updated_at, and keeps an operator-supplied updated_by', async () => {
    const operator = '00000000-0000-4000-8000-0000000000aa';
    const row = await one<{ updated_by: string | null; fresh: boolean }>(
      tx,
      `UPDATE feature_flags SET audience = '{"percent": 5}', updated_by = $2
        WHERE key = $1 RETURNING updated_by, updated_at >= now() AS fresh`,
      ['v2_viewings', operator],
    );
    expect(row.updated_by).toBe(operator);
    expect(row.fresh).toBe(true);
  });

  it('rejects a malformed key and a non-object audience', async () => {
    const badKey = await attempt(tx, () => tx.query(`INSERT INTO feature_flags (key) VALUES ('V2-Bad Key')`));
    expect(badKey.ok).toBe(false);
    const badAudience = await attempt(tx, () =>
      tx.query(`INSERT INTO feature_flags (key, audience) VALUES ('ok_key', '[]')`),
    );
    expect(badAudience.ok).toBe(false);
  });

  it('anon and authenticated cannot read or write the table, but can call the definer functions', async () => {
    for (const role of ['anon', 'authenticated']) {
      const denied = await attempt(tx, async () => {
        await tx.query(`SET LOCAL ROLE ${role}`);
        await tx.query(`SELECT * FROM feature_flags`);
      });
      expect(denied.ok, `${role} select`).toBe(false);

      const written = await attempt(tx, async () => {
        await tx.query(`SET LOCAL ROLE ${role}`);
        await tx.query(`UPDATE feature_flags SET enabled = true`);
      });
      expect(written.ok, `${role} update`).toBe(false);

      const allowed = await attempt(tx, async () => {
        await tx.query(`SET LOCAL ROLE ${role}`);
        const { rows } = await tx.query(`SELECT list_feature_flags() AS data, current_profile_role() AS role`);
        expect(rows).toHaveLength(1);
      });
      expect(allowed, `${role} definer functions`).toEqual({ ok: true });
    }
  });

  it('current_profile_role() is null for a guest and an unknown profile, and the role for a real one', async () => {
    await actAs(tx, null);
    expect((await one<{ r: string | null }>(tx, `SELECT current_profile_role() AS r`)).r).toBeNull();

    const { id } = await one<{ id: string }>(
      tx,
      `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Flag Moderator', 'moderator') RETURNING id`,
    );
    await actAs(tx, id);
    expect((await one<{ r: string | null }>(tx, `SELECT current_profile_role() AS r`)).r).toBe('moderator');

    await actAs(tx, '00000000-0000-4000-8000-0000000000bb');
    expect((await one<{ r: string | null }>(tx, `SELECT current_profile_role() AS r`)).r).toBeNull();
  });
});
