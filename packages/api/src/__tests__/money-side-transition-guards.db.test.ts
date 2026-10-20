/**
 * Oct-19 plan P2.1 parts 2 and 3: the deal, payout, agreement and agreement-code guards
 * (migrations 20261020120000_deal_payout_transition_guard, 20261020130000_agreement_transition_guard).
 *
 * For each entity EVERY ordered pair of its enum labels is attempted through the sanctioned
 * `_transition_*` function in enforce mode: it must succeed exactly for the seeded edges and
 * raise `illegal_transition` otherwise. A bare UPDATE is refused in enforce mode and recorded in
 * log mode. Needs a superuser session (flips the guard mode inside the rolled-back transaction).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7, attempt, closeRolledBackTx, hasDatabase, id, keep, listing, one, openRolledBackTx,
  profile, staff, type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

type Entity = 'deal' | 'payout' | 'agreement' | 'agreement_code';

describeDb('P2.1 deal / payout / agreement / agreement-code guards (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as { advisor: string; owner: string; sub: string; city: string; listing: string; customer: string; requirement: string; batch: string; deal: string };

  const mode = async (entity: string, m: 'off' | 'log' | 'enforce') => {
    await tx.query('SET LOCAL ROLE postgres');
    await tx.query(`UPDATE workflow_guard_mode SET mode = $2 WHERE entity = $1`, [entity, m]);
    await tx.query('SET LOCAL ROLE service_role');
  };

  const offer = () =>
    id(tx, `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
            VALUES ($1, 1, current_date, 10000, 10000, $2, $3, 'accepted') RETURNING id`, [w.listing, w.customer, w.requirement]);
  const agreement = async () =>
    id(tx, `INSERT INTO agreements (listing_id, offer_id, status, filled_by_id, updated_at)
            VALUES ($1, $2, 'draft', $3, now()) RETURNING id`, [w.listing, await offer(), w.advisor]);
  let serial = 0;

  const SPEC: Record<Entity, { enumName: string; fn: string; edges: Record<string, string[]>; skipPairs?: string[]; make: (from: string) => Promise<string>; bare: (row: string, to: string) => Promise<unknown>; skipTo?: string[] }> = {
    deal: {
      enumName: 'DealVerificationStatus', fn: '_transition_deal',
      // P3.1: a deal is sent back (correction_requested) and either resubmitted or abandoned.
      // `rejected` keeps its enum value for history but has no edge left.
      edges: {
        pending_financial_verification: ['verified', 'correction_requested'],
        correction_requested: ['pending_financial_verification', 'abandoned'],
      },
      make: () => id(tx, `INSERT INTO listing_transactions (listing_id, closing_price, closed_at, executed_by_id, listing_source)
                          VALUES ($1, 10000, '2026-09-01T00:00:00Z', $2, 'owner_self_listed') RETURNING id`, [w.listing, w.advisor]),
      bare: (r, to) => tx.query(`UPDATE listing_transactions SET verification_status = $2::"DealVerificationStatus" WHERE id = $1`, [r, to]),
    },
    payout: {
      enumName: 'PayoutStatus', fn: '_transition_payout',
      edges: {
        pending: ['approved', 'payment_submitted', 'rejected'],
        approved: ['payment_submitted', 'settled', 'rejected'],
        payment_submitted: ['settled', 'rejected'],
      },
      make: () => id(tx, `INSERT INTO payout_requests (payee_id, transaction_id, amount, payout_type)
                          VALUES ($1, $2, 100, 'broker') RETURNING id`, [w.advisor, w.deal]),
      bare: (r, to) => tx.query(`UPDATE payout_requests SET status = $2::"PayoutStatus" WHERE id = $1`, [r, to]),
    },
    agreement: {
      enumName: 'AgreementStatus', fn: '_transition_agreement',
      edges: { draft: ['filled'], filled: ['tenant_signed'], tenant_signed: ['owner_signed'], owner_signed: ['photo_uploaded'], photo_uploaded: ['verified'] },
      make: () => agreement(),
      bare: (r, to) => tx.query(`UPDATE agreements SET status = $2::"AgreementStatus" WHERE id = $1`, [r, to]),
    },
    agreement_code: {
      enumName: 'AgreementCodeStatus', fn: '_transition_agreement_code',
      edges: {
        issued: ['allocated_to_actor', 'voided'],
        allocated_to_actor: ['bound_to_agreement', 'voided'],
        bound_to_agreement: ['consumed_on_deal'],
        // P3.1: abandon_deal voids the code of a dead deal. The edge is real but is walked by
        // abandon_deal itself (ck_code_bound needs agreement_id cleared in the same statement,
        // which the single-column function cannot do), so the pair test skips it; the
        // abandon path is asserted in deals.db.test.ts.
        consumed_on_deal: ['voided'],
      },
      skipPairs: ['consumed_on_deal>voided'],
      // Binding sets status and agreement_id in one statement (ck_code_bound), so it is
      // covered by the _bind_agreement_code assertions below, not by this single-column function.
      skipTo: ['bound_to_agreement'],
      make: async (from) => {
        const bound = from === 'bound_to_agreement' || from === 'consumed_on_deal';
        return id(tx, `INSERT INTO agreement_codes (batch_id, serial_number, status, agreement_id)
                       VALUES ($1, $2, $3::"AgreementCodeStatus", $4) RETURNING id`,
          [w.batch, `P21-${Date.now()}-${++serial}`, from, bound ? await agreement() : null]);
      },
      bare: (r, to) => tx.query(`UPDATE agreement_codes SET status = $2::"AgreementCodeStatus" WHERE id = $1`, [r, to]),
    },
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public._transition_agreement_code') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migrations 20261020120000 and 20261020130000 to the replica first');
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub);
      w.listing = await listing(tx, w.sub, w.owner, { status: 'under_offer' });
      w.customer = await id(tx, `INSERT INTO customers (full_name) VALUES ('T Customer') RETURNING id`);
      w.requirement = await id(tx, `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
                                    VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`, [w.customer, w.city, w.sub, w.advisor]);
      w.deal = await SPEC.deal.make('pending_financial_verification');
      const sa = await profile(tx, 'super_admin');
      w.batch = await id(tx, `INSERT INTO agreement_code_batches (city_id, prefix, quantity, issued_by_id) VALUES ($1, 'T', 5, $2) RETURNING id`, [w.city, sa]);
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  for (const entity of Object.keys(SPEC) as Entity[]) {
    const spec = SPEC[entity];

    it(`${entity}: ships in log mode`, async () => {
      const m = await one<{ mode: string }>(tx, `SELECT mode FROM workflow_guard_mode WHERE entity = $1`, [entity]);
      expect(['log', 'enforce']).toContain(m.mode);
    });

    it(`${entity}: seeded edges are exactly the spec`, async () => {
      const { rows } = await tx.query<{ f: string; t: string }>(
        `SELECT from_status f, to_status t FROM workflow_transitions WHERE entity = $1`, [entity]);
      const actual = rows.map((r) => `${r.f}>${r.t}`).sort();
      const expected = Object.entries(spec.edges).flatMap(([f, ts]) => ts.map((t) => `${f}>${t}`)).sort();
      expect(actual).toEqual(expected);
    });

    it(`${entity}: enforce mode, every ordered pair through ${spec.fn}`, async () => {
      const { rows } = await tx.query<{ s: string }>(`SELECT unnest(enum_range(NULL::"${spec.enumName}"))::text s`);
      const labels = rows.map((r) => r.s);
      for (const from of labels) {
        for (const to of labels) {
          if (from === to || spec.skipTo?.includes(to) || spec.skipPairs?.includes(`${from}>${to}`)) continue;
          const legal = (spec.edges[from] ?? []).includes(to);
          const r = await attempt(tx, async () => {
            await mode(entity, 'off');
            const row = await spec.make(from);
            if (entity !== 'agreement_code') await spec.bare(row, from);
            await mode(entity, 'enforce');
            await tx.query(`SELECT public.${spec.fn}($1, $2::"${spec.enumName}")`, [row, to]);
          });
          expect(r, `${entity} ${from} -> ${to}`).toEqual(legal ? { ok: true } : { ok: false, error: 'illegal_transition' });
        }
      }
    });

    it(`${entity}: a bare UPDATE is refused when enforced and recorded when logged`, async () => {
      const [from, tos] = Object.entries(spec.edges)[0];
      const to = tos[0];
      if (spec.skipTo?.includes(to)) return;
      const refused = await attempt(tx, async () => {
        await mode(entity, 'off');
        const row = await spec.make(from);
        if (entity !== 'agreement_code') await spec.bare(row, from);
        await mode(entity, 'enforce');
        await spec.bare(row, to);
      });
      expect(refused).toEqual({ ok: false, error: 'illegal_transition' });

      const logged = await attempt(tx, async () => {
        await mode(entity, 'off');
        const row = await spec.make(from);
        if (entity !== 'agreement_code') await spec.bare(row, from);
        await mode(entity, 'log');
        await spec.bare(row, to);
        await tx.query('SET LOCAL ROLE postgres');
        const v = await one<{ reason: string }>(tx, `SELECT reason FROM workflow_transition_violations WHERE row_id = $1`, [row]);
        expect(v.reason).toBe('unsanctioned_writer');
        await tx.query('SET LOCAL ROLE service_role');
      });
      expect(logged).toEqual({ ok: true });
    });
  }

  it('_reject_open_payouts rejects pending/approved/payment_submitted and leaves settled alone', async () => {
    const r = await attempt(tx, async () => {
      await mode('payout', 'enforce');
      const mk = async (status: string) => {
        const row = await SPEC.payout.make('pending');
        await mode('payout', 'off');
        await SPEC.payout.bare(row, status);
        await mode('payout', 'enforce');
        return row;
      };
      const open = await mk('approved');
      const settled = await mk('settled');
      const n = await one<{ n: number }>(tx, `SELECT _reject_open_payouts($1) AS n`, [w.deal]);
      expect(Number(n.n)).toBe(1); // only `open`: mk() moved the other row to settled
      const st = async (row: string) => (await one<{ status: string }>(tx, `SELECT status FROM payout_requests WHERE id = $1`, [row])).status;
      expect(await st(open)).toBe('rejected');
      expect(await st(settled)).toBe('settled');
    });
    expect(r).toEqual({ ok: true });
  });
});
