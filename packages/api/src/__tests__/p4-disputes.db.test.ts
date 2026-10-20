/**
 * Oct-19 plan P4.7: disputes about a deal or a payout (audit G3).
 *
 * Needs a database (see db-harness.ts) with migrations 20261023120000 and 20261023130000.
 * Every write is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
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

describeDb('P4.7 deal and payout disputes (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; otherCity: string; sub: string; owner: string; cityAdmin: string; otherCityAdmin: string;
    finance: string; broker: string; stranger: string; superAdmin: string; subAdmin: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({});
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public.raise_dispute') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migrations 20261023120000 and 20261023130000 to the replica first');
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.otherCity = await id(tx, `INSERT INTO cities (name) VALUES ('T Other ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.cityAdmin = await staff.cityAdmin(tx, w.city);
      w.otherCityAdmin = await staff.cityAdmin(tx, w.otherCity);
      w.finance = await profile(tx, 'city_finance', 'T Finance');
      await tx.query(`INSERT INTO city_finance_profiles (id, assigned_city_id) VALUES ($1, $2)`, [w.finance, w.city]);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.stranger = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.superAdmin = await profile(tx, 'super_admin');
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  /** A legacy-dated deal (no offer needed) and one broker payout on it. */
  async function dealWithPayout(status = 'pending') {
    const l = await listing(tx, w.sub, w.owner, { broker: w.broker, status: 'rented' });
    const deal = await id(
      tx,
      `INSERT INTO listing_transactions (listing_id, closing_price, closed_at, executed_by_id, listing_source)
       VALUES ($1, 10000, '2026-09-01T00:00:00Z', $2, 'owner_self_listed') RETURNING id`,
      [l, w.broker],
    );
    const payout = await id(
      tx,
      `INSERT INTO payout_requests (payee_id, transaction_id, amount, status, payout_type)
       VALUES ($1, $2, 250.00, $3::"PayoutStatus", 'broker') RETURNING id`,
      [w.broker, deal, status],
    );
    return { deal, payout };
  }

  const raise = async (who: string, type: string, subject: string, reason = 'Amount is wrong') => {
    await actAs(tx, who);
    const { rows } = await tx.query(`SELECT raise_dispute($1, $2, $3) AS r`, [type, subject, reason]);
    return rows[0].r as { id: string; subject_type: string; frozen_amount: string | null };
  };

  const refused = async (fn: () => Promise<unknown>) => {
    const r = await attempt(tx, fn);
    if (r.ok) throw new Error('expected the call to be refused');
    return r.error;
  };

  it('a payout dispute puts the payout on hold (dispute_hold), and resolution releases it', async () => {
    const r = await attempt(tx, async () => {
      const { payout, deal } = await dealWithPayout();
      const d = await raise(w.cityAdmin, 'payout', payout);
      expect(Number(d.frozen_amount)).toBe(250);

      expect(
        await one<Record<string, unknown>>(
          tx,
          `SELECT recipient_id, amount::text, entry_type::text FROM transaction_ledger_entries WHERE transaction_id = $1 AND entry_type = 'dispute_hold'`,
          [deal],
        ),
      ).toEqual({ recipient_id: w.broker, amount: '250.00', entry_type: 'dispute_hold' });

      // The payout cannot move forward while the dispute is open...
      await actAs(tx, null);
      expect(await refused(() => tx.query(`UPDATE payout_requests SET status = 'approved' WHERE id = $1`, [payout]))).toBe('payout_on_hold');

      // ...and once it is no longer pending, it can (the resolution releases the hold).
      await tx.query(`UPDATE disputes SET status = 'payout_released' WHERE id = $1`, [d.id]);
      await tx.query(`UPDATE payout_requests SET status = 'approved' WHERE id = $1`, [payout]);
    });
    expect(r).toEqual({ ok: true });
  });

  it('a held payout can still be rejected', async () => {
    const r = await attempt(tx, async () => {
      const { payout } = await dealWithPayout();
      await raise(w.finance, 'payout', payout);
      await actAs(tx, null);
      await tx.query(`UPDATE payout_requests SET status = 'rejected' WHERE id = $1`, [payout]);
    });
    expect(r).toEqual({ ok: true });
  });

  it('a deal dispute freezes nothing', async () => {
    const r = await attempt(tx, async () => {
      const { deal } = await dealWithPayout();
      const d = await raise(w.superAdmin, 'deal', deal, 'Commission looks wrong');
      expect(d.frozen_amount).toBeNull();
      expect(
        (await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM transaction_ledger_entries WHERE transaction_id = $1 AND entry_type = 'dispute_hold'`, [deal])).n,
      ).toBe('0');
    });
    expect(r).toEqual({ ok: true });
  });

  it('who may raise: the payee, the city admin and finance of the city, super admin; nobody else', async () => {
    const r = await attempt(tx, async () => {
      const a = await dealWithPayout();
      await raise(w.broker, 'payout', a.payout); // the payee
      const b = await dealWithPayout();
      await raise(w.finance, 'deal', b.deal);
      const c = await dealWithPayout();
      expect(await refused(() => raise(w.otherCityAdmin, 'payout', c.payout))).toBe('forbidden');
      expect(await refused(() => raise(w.stranger, 'payout', c.payout))).toBe('forbidden');
      expect(await refused(() => raise(w.subAdmin, 'deal', c.deal))).toBe('forbidden');
    });
    expect(r).toEqual({ ok: true });
  });

  it('one open dispute per object, a reason is required, a settled payout is not disputable', async () => {
    const r = await attempt(tx, async () => {
      const { payout, deal } = await dealWithPayout();
      expect(await refused(() => raise(w.cityAdmin, 'deal', deal, '  '))).toBe('reason_required');
      await raise(w.cityAdmin, 'deal', deal);
      expect(await refused(() => raise(w.cityAdmin, 'deal', deal, 'again please'))).toBe('dispute_exists');

      const done = await dealWithPayout('settled');
      expect(await refused(() => raise(w.cityAdmin, 'payout', done.payout))).toBe('payout_not_disputable');
      expect(await refused(() => raise(w.cityAdmin, 'showing', payout))).toBe('invalid_input');
    });
    expect(r).toEqual({ ok: true });
  });

  it('records the city and the raiser, and the audit row', async () => {
    const r = await attempt(tx, async () => {
      const { deal } = await dealWithPayout();
      const d = await raise(w.cityAdmin, 'deal', deal);
      expect(
        await one<Record<string, unknown>>(tx, `SELECT city_id, raised_by_id, subject_type::text, subject_id FROM disputes WHERE id = $1`, [d.id]),
      ).toEqual({ city_id: w.city, raised_by_id: w.cityAdmin, subject_type: 'deal', subject_id: deal });
      expect(
        (await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM audit_logs WHERE entity_type = 'dispute' AND entity_id = $1 AND action = 'dispute_initiated'`, [d.id])).n,
      ).toBe('1');
    });
    expect(r).toEqual({ ok: true });
  });
});
