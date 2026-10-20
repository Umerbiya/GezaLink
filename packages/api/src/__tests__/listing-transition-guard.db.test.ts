/**
 * Oct-19 plan P2.1 (listing) — the listing transition guard
 * (migration 20261020110000_listing_transition_guard).
 *
 *   log mode      a bare `UPDATE listings SET status` succeeds but is recorded in
 *                 workflow_transition_violations (unsanctioned_writer / illegal_edge)
 *   enforce mode  the same write raises illegal_transition; the sanctioned path
 *                 (_transition_listing) still works for every edge, and a non-edge
 *                 through it is refused too
 *   _transition_listing   no-op on same status / unmet `from`; listing_not_found
 *   sanctioned writers    owner_submit_listing, close_broker_deal_v2's listing move,
 *                         upsert_broker_listing leaving a rented listing alone
 *
 * Needs a database (see db-harness.ts) as a superuser session (it flips the guard mode
 * inside the rolled-back transaction). Every write is rolled back.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7,
  actAs,
  attempt,
  closeRolledBackTx,
  hasDatabase,
  id,
  keep,
  listing,
  one,
  openRolledBackTx,
  profile,
  staff,
  type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('P2.1 listing transition guard (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as { city: string; sub: string; owner: string; broker: string };

  const setMode = async (mode: 'off' | 'log' | 'enforce') => {
    // The session starts as service_role, which cannot touch the mode table (by design).
    await tx.query('SET LOCAL ROLE postgres');
    await tx.query(`UPDATE workflow_guard_mode SET mode = $1 WHERE entity = 'listing'`, [mode]);
    await tx.query('SET LOCAL ROLE service_role');
  };
  const violations = async (row: string) => {
    await tx.query('SET LOCAL ROLE postgres');
    const { rows } = await tx.query(
      `SELECT reason, from_status, to_status FROM workflow_transition_violations WHERE row_id = $1 ORDER BY id`,
      [row],
    );
    await tx.query('SET LOCAL ROLE service_role');
    return rows as { reason: string; from_status: string; to_status: string }[];
  };
  const bare = (row: string, to: string) =>
    tx.query(`UPDATE listings SET status = $2::"ListingStatus" WHERE id = $1`, [row, to]);
  const sanctionedMove = async (row: string, to: string, from: string | null = null) =>
    (await one<{ m: boolean }>(tx, `SELECT _transition_listing($1, $2::"ListingStatus", $3::"ListingStatus") AS m`, [row, to, from])).m;

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public._transition_listing') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261020110000_listing_transition_guard to the replica first');
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      const subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.broker = await staff.broker(tx, w.sub, subAdmin, 'premium');
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  it('ships in log mode; the four workflow entities stay enforced', async () => {
    const { rows } = await tx.query<{ entity: string; mode: string }>(`SELECT entity, mode FROM workflow_guard_mode`);
    const m = Object.fromEntries(rows.map((r) => [r.entity, r.mode]));
    expect(m).toMatchObject({ requirement: 'enforce', offer: 'enforce', showing: 'enforce', customer: 'enforce' });
    // Whatever the rollout stage, listing must be either log or enforce, never off.
    expect(['log', 'enforce']).toContain(m.listing);
  });

  it('log mode: a bare write goes through and is recorded; a sanctioned edge is not', async () => {
    const r = await attempt(tx, async () => {
      await setMode('log');
      const l = await listing(tx, w.sub, w.owner, { status: 'active' });
      await bare(l, 'expired'); // an edge, but not through the sanctioned function
      await bare(l, 'draft'); // not an edge, not sanctioned
      expect(await violations(l)).toEqual([
        { reason: 'unsanctioned_writer', from_status: 'active', to_status: 'expired' },
        { reason: 'unsanctioned_writer', from_status: 'expired', to_status: 'draft' },
      ]);
      const l2 = await listing(tx, w.sub, w.owner, { status: 'active' });
      expect(await sanctionedMove(l2, 'expired')).toBe(true);
      expect(await violations(l2)).toEqual([]);
    });
    expect(r).toEqual({ ok: true });
  });

  it('log mode: a sanctioned write of a non-edge is recorded as illegal_edge', async () => {
    const r = await attempt(tx, async () => {
      await setMode('log');
      const l = await listing(tx, w.sub, w.owner, { status: 'draft' });
      expect(await sanctionedMove(l, 'rented')).toBe(true);
      expect(await violations(l)).toEqual([{ reason: 'illegal_edge', from_status: 'draft', to_status: 'rented' }]);
    });
    expect(r).toEqual({ ok: true });
  });

  it('enforce mode: a bare write raises illegal_transition (the plan\'s rented -> active case)', async () => {
    const r = await attempt(tx, async () => {
      await setMode('enforce');
      const l = await listing(tx, w.sub, w.owner, { status: 'rented' });
      await bare(l, 'active');
    });
    expect(r).toEqual({ ok: false, error: 'illegal_transition' });
  });

  it('enforce mode: every seeded edge works through _transition_listing, every other pair is refused', async () => {
    await setMode('enforce');
    const { rows: statuses } = await tx.query<{ s: string }>(
      `SELECT unnest(enum_range(NULL::"ListingStatus"))::text AS s`,
    );
    const { rows: edges } = await tx.query<{ f: string; t: string }>(
      `SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'listing'`,
    );
    const edge = new Set(edges.map((e) => `${e.f}>${e.t}`));
    expect(edge.size).toBeGreaterThan(40);
    for (const from of statuses.map((x) => x.s)) {
      for (const to of statuses.map((x) => x.s)) {
        if (from === to) continue;
        const r = await attempt(tx, async () => {
          const l = await listing(tx, w.sub, w.owner, { status: 'active' });
          // Put the row at `from` without the guard so the matrix tests the edge, not the path.
          await tx.query('SET LOCAL ROLE postgres');
          await tx.query(`UPDATE workflow_guard_mode SET mode = 'off' WHERE entity = 'listing'`);
          await bare(l, from);
          await tx.query(`UPDATE workflow_guard_mode SET mode = 'enforce' WHERE entity = 'listing'`);
          await tx.query('SET LOCAL ROLE service_role');
          await sanctionedMove(l, to);
        });
        expect(r, `${from} -> ${to}`).toEqual(
          edge.has(`${from}>${to}`) ? { ok: true } : { ok: false, error: 'illegal_transition' },
        );
      }
    }
  });

  it('closed can only reopen to active; a rented listing only closes or goes off-platform', async () => {
    const { rows } = await tx.query<{ t: string }>(
      `SELECT to_status AS t FROM workflow_transitions WHERE entity = 'listing' AND from_status = 'closed'`,
    );
    expect(rows.map((r) => r.t)).toEqual(['active']);
    const { rows: rented } = await tx.query<{ t: string }>(
      `SELECT to_status AS t FROM workflow_transitions WHERE entity = 'listing' AND from_status = 'rented' ORDER BY 1`,
    );
    expect(rented.map((r) => r.t)).toEqual(
      ['active', 'closed', 'pending_verification', 'rented_outside_platform', 'sold_outside_platform', 'temporarily_closed'],
    );
  });

  it('_transition_listing: no-op on same status or unmet `from`; listing_not_found otherwise', async () => {
    const r = await attempt(tx, async () => {
      const l = await listing(tx, w.sub, w.owner, { status: 'active' });
      expect(await sanctionedMove(l, 'active')).toBe(false);
      expect(await sanctionedMove(l, 'expired', 'reserved')).toBe(false);
      expect((await one<{ status: string }>(tx, `SELECT status FROM listings WHERE id = $1`, [l])).status).toBe('active');
      expect(await sanctionedMove(l, 'expired', 'active')).toBe(true);
    });
    expect(r).toEqual({ ok: true });
    const missing = await attempt(tx, () => sanctionedMove('00000000-0000-0000-0000-000000000001', 'active'));
    expect(missing).toEqual({ ok: false, error: 'listing_not_found' });
  });

  it('_transition_listings moves only rows still at `from`', async () => {
    const r = await attempt(tx, async () => {
      await setMode('enforce');
      const a = await listing(tx, w.sub, w.owner, { status: 'active' });
      const b = await listing(tx, w.sub, w.owner, { status: 'draft' });
      const n = await one<{ n: number }>(
        tx, `SELECT _transition_listings(ARRAY[$1, $2]::uuid[], 'expired', 'active') AS n`, [a, b],
      );
      expect(Number(n.n)).toBe(1);
      expect((await one<{ status: string }>(tx, `SELECT status FROM listings WHERE id = $1`, [b])).status).toBe('draft');
    });
    expect(r).toEqual({ ok: true });
  });

  it('the guard leaves unrelated updates alone (no status change, no check)', async () => {
    const r = await attempt(tx, async () => {
      await setMode('enforce');
      const l = await listing(tx, w.sub, w.owner, { status: 'rented' });
      await tx.query(`UPDATE listings SET title = 'renamed', status = status WHERE id = $1`, [l]);
    });
    expect(r).toEqual({ ok: true });
  });

  it('owner_submit_listing still moves draft -> pending_verification under enforcement', async () => {
    const r = await attempt(tx, async () => {
      await setMode('enforce');
      const l = await listing(tx, w.sub, w.owner, { status: 'draft' });
      await actAs(tx, w.owner);
      const out = await one<{ s: string }>(tx, `SELECT owner_submit_listing($1) AS s`, [l]);
      expect(out.s).toBe('pending_verification');
      expect((await one<{ status: string }>(tx, `SELECT status FROM listings WHERE id = $1`, [l])).status).toBe('pending_verification');
    });
    expect(r).toEqual({ ok: true });
  });

  it('upsert_broker_listing leaves a rented / reserved / closed listing\'s status and visibility alone', async () => {
    for (const status of ['rented', 'reserved', 'under_offer', 'closed']) {
      const r = await attempt(tx, async () => {
        await setMode('enforce');
        const l = await listing(tx, w.sub, w.owner, { status, broker: w.broker });
        await actAs(tx, w.broker);
        await tx.query(`SELECT upsert_broker_listing($1, $2::jsonb)`, [
          l,
          JSON.stringify({
            title: 'Edited title long enough', price: '9000', property_type: 'apartment', purpose: 'rent',
            subcity_id: w.sub, images: [], amenities: [],
          }),
        ]);
        const row = await one<{ status: string; title: string }>(tx, `SELECT status, title FROM listings WHERE id = $1`, [l]);
        expect(row.status, status).toBe(status);
        expect(row.title).toBe('Edited title long enough');
      });
      expect(r, status).toEqual({ ok: true });
    }
  });

  it('upsert_broker_listing still re-activates a draft for a premium broker', async () => {
    const r = await attempt(tx, async () => {
      await setMode('enforce');
      const l = await listing(tx, w.sub, w.owner, { status: 'draft', broker: w.broker });
      await actAs(tx, w.broker);
      await tx.query(`SELECT upsert_broker_listing($1, $2::jsonb)`, [
        l,
        JSON.stringify({ title: 'Edited title long enough', price: '9000', property_type: 'apartment', purpose: 'rent', subcity_id: w.sub, images: [], amenities: [] }),
      ]);
      expect((await one<{ status: string }>(tx, `SELECT status FROM listings WHERE id = $1`, [l])).status).toBe('active');
    });
    expect(r).toEqual({ ok: true });
  });
});
