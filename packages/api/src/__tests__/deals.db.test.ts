/**
 * Workflow rewrite, Phase 2.8 — deals and the agreement-code boundary
 * (docs/new/implementation_plan/stage-2.md §Phase 2.8, `deals.db.test.ts`).
 *
 * Drives the real RPCs end to end (save_agreement_draft, mark_agreement_*_signed,
 * register_agreement_photo, close_broker_deal_v2) as the actors the acceptance
 * criteria name, and the TS half (`validateAndConsumeAgreementCode`,
 * `fulfillRequirementForDeal`) against the same rows.
 *
 *   Deal test   close -> verify: requirement fulfilled with fulfilled_deal_id, customer
 *               still active, other open offers withdrawn, a second deal on the same
 *               listing succeeds
 *   AG1 / AG2 / AG3 and the four negatives
 *
 * Needs a database (see db-harness.ts) with migration 20261003160000_workflow_deals.
 * Every write is rolled back.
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

const PAYLOAD = (serial: string, extra: Record<string, unknown> = {}) => ({
  closing_price: '10000',
  contract_type: 'rental',
  buyer_name: 'T Tenant',
  buyer_phone: '+251911000001',
  seller_name: 'T Owner',
  seller_phone: '+251911000002',
  payment_channel: 'cash',
  payment_reference: 'REF-1',
  agreement_code: serial,
  ...extra,
});

describeDb('Phase 2.8 deals (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string; owner: string; advisor: string; subAdmin: string; cityAdmin: string;
    broker: string; unrelatedBroker: string; superAdmin: string; batch: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public.close_broker_deal_v2') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261003160000_workflow_deals to the replica first');

    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub);
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.cityAdmin = await staff.cityAdmin(tx, w.city);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.unrelatedBroker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.superAdmin = await profile(tx, 'super_admin');
      w.batch = await id(
        tx,
        `INSERT INTO agreement_code_batches (city_id, prefix, quantity, issued_by_id) VALUES ($1, 'T', 50, $2) RETURNING id`,
        [w.city, w.superAdmin],
      );
      // A rule for this city, so the commission lookup resolves inside the rollback.
      await tx.query(
        `INSERT INTO commission_rules (city_id, contract_type, listing_source, total_commission_pct, company_pct,
                                       city_pct, subcity_pct, broker_pct, effective_from, created_by_id)
         VALUES ($1, 'rental', 'owner_self_listed', 0.05, 0.4, 0.2, 0.2, 0.2, now() - interval '1 day', $2)`,
        [w.city, w.superAdmin],
      );
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  // ---- fixtures -----------------------------------------------------------

  interface Scenario {
    listing: string; customer: string; requirement: string; offer: string; showing: string;
  }

  /** A listing (brokered by `broker`, or by nobody), a live requirement owned by the advisor, an accepted offer and a completed showing. */
  async function scenario(
    broker: string | null = w.broker,
    opts: { listing?: string; executor?: string; sub?: string } = {},
  ): Promise<Scenario> {
    const l = opts.listing ?? (await listing(tx, opts.sub ?? w.sub, w.owner, { broker, status: 'under_offer' }));
    const customer = await id(tx, `INSERT INTO customers (full_name) VALUES ('T Customer') RETURNING id`);
    const requirement = await id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
       VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`,
      [customer, w.city, w.sub, w.advisor],
    );
    const offer = await id(
      tx,
      `INSERT INTO offers (listing_id, tenant_id, occupant_count, move_in_date, initial_amount, current_amount,
                           status, customer_id, requirement_id, status_v2)
       VALUES ($1, $2, 1, current_date, 10000, 10000, 'accepted', $3, $4, 'accepted') RETURNING id`,
      [l, w.owner, customer, requirement],
    );
    const showing = await id(
      tx,
      `INSERT INTO showing_requests (listing_id, client_id, customer_id, requirement_id, status_v2, assigned_rep_id)
       VALUES ($1, $2, $3, $4, 'confirmed', $5) RETURNING id`,
      [l, w.owner, customer, requirement, opts.executor ?? w.advisor],
    );
    await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [showing, opts.executor ?? w.advisor]);
    await tx.query(`SELECT _transition_showing($1, 'completed', $2)`, [showing, opts.executor ?? w.advisor]);
    return { listing: l, customer, requirement, offer, showing };
  }

  let seq = 0;
  /** An allocated code in `holder`'s custody. */
  async function code(holder: string): Promise<string> {
    const serial = `T-${Date.now()}-${++seq}`;
    await tx.query(
      `INSERT INTO agreement_codes (batch_id, serial_number, status, allocated_to_id, allocated_at)
       VALUES ($1, $2, 'allocated_to_actor', $3, now())`,
      [w.batch, serial, holder],
    );
    return serial;
  }

  const rpc = async <T = Record<string, unknown>>(who: string, sql: string, params: unknown[]): Promise<T> => {
    await actAs(tx, who);
    const { rows } = await tx.query(sql, params);
    return rows[0].r as T;
  };

  /** Capture through to the photo: `by` fills, signs for both parties and photographs; the code is `by`'s own. */
  async function capture(s: Scenario, opts: { by?: string; fourArg?: boolean } = {}) {
    const by = opts.by ?? w.advisor;
    const a = await rpc<{ id: string }>(
      by,
      `SELECT save_agreement_draft($1, $2::jsonb) AS r`,
      [`draft-${s.offer}`, JSON.stringify({
        offer_id: s.offer, owner_name: 'T Owner', owner_phone: '+251911000002',
        tenant_name: 'T Tenant', tenant_phone: '+251911000001', agreed_amount: '10000',
      })],
    );
    await rpc(by, `SELECT mark_agreement_tenant_signed($1, now()) AS r`, [a.id]);
    await rpc(by, `SELECT mark_agreement_owner_signed($1, now()) AS r`, [a.id]);
    const serial = await code(by);
    if (opts.fourArg === false) {
      await rpc(by, `SELECT register_agreement_photo($1, 'agreements/x.jpg', 'hash') AS r`, [a.id]);
    } else {
      await rpc(by, `SELECT register_agreement_photo($1, 'agreements/x.jpg', 'hash', $2) AS r`, [a.id, serial]);
    }
    return { agreement: a.id, serial };
  }

  /** The error message of a call that must fail (the savepoint keeps the transaction usable). */
  async function refused(fn: () => Promise<unknown>): Promise<string> {
    const r = await attempt(tx, fn);
    if (r.ok) throw new Error('expected the call to be refused');
    return r.error;
  }

  const close = (who: string, offer: string, serial: string, extra: Record<string, unknown> = {}) =>
    rpc<{ transaction_id: string }>(who, `SELECT close_broker_deal_v2($1, $2::jsonb) AS r`, [
      offer, JSON.stringify(PAYLOAD(serial, extra)),
    ]);

  // ---- the deal test ------------------------------------------------------

  it('close -> verify: requirement fulfilled, customer active, siblings withdrawn, the listing can be dealt again', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const sibling = await id(
        tx,
        `INSERT INTO offers (listing_id, tenant_id, occupant_count, move_in_date, initial_amount, current_amount,
                             status, customer_id, requirement_id, status_v2)
         VALUES ($1, $2, 1, current_date, 9000, 9000, 'awaiting_owner', $3, $4, 'submitted') RETURNING id`,
        [s.listing, w.owner, s.customer, s.requirement],
      );
      const { serial } = await capture(s);
      const deal = await close(w.broker, s.offer, serial);

      // Closing does not fulfill: finance verification does, in its own transaction.
      expect(
        (await one<{ status: string }>(tx, `SELECT status::text FROM property_requirements WHERE id = $1`, [s.requirement])).status,
      ).toBe('active');

      // What finance.ts#verifyDeal does after materializing the transaction.
      await actAs(tx, null);
      await tx.query(
        `SELECT _transition_requirement($1, 'fulfilled'::"RequirementStatus", $2, NULL, NULL, $3)`,
        [s.requirement, w.superAdmin, deal.transaction_id],
      );

      expect(
        await one<Record<string, unknown>>(
          tx,
          `SELECT status::text, fulfilled_deal_id FROM property_requirements WHERE id = $1`,
          [s.requirement],
        ),
      ).toEqual({ status: 'fulfilled', fulfilled_deal_id: deal.transaction_id });
      expect((await one<{ status: string }>(tx, `SELECT status::text FROM customers WHERE id = $1`, [s.customer])).status).toBe('active');
      expect(
        (await one<{ status_v2: string }>(tx, `SELECT status_v2::text FROM offers WHERE id = $1`, [sibling])).status_v2,
      ).toBe('withdrawn');

      // A year on, the same listing is dealt again: listing_id is no longer unique.
      await tx.query(`UPDATE listing_transactions SET closed_at = now() - interval '1 year' WHERE id = $1`, [deal.transaction_id]);
      const s2 = await scenario(w.broker, { listing: s.listing });
      const second = await id(
        tx,
        `INSERT INTO listing_transactions (listing_id, closing_price, closed_at, executed_by_id, listing_source, offer_id)
         VALUES ($1, 11000, now(), $2, 'owner_self_listed', $3) RETURNING id`,
        [s.listing, w.broker, s2.offer],
      );
      expect(second).toBeTruthy();
    });
    expect(r).toEqual({ ok: true });
  });

  it('one deal per offer: closing the same offer twice is deal_exists', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const { serial } = await capture(s);
      await close(w.broker, s.offer, serial);
      expect(await refused(() => close(w.broker, s.offer, serial))).toBe('deal_exists');
    });
    expect(r).toEqual({ ok: true });
  });

  // ---- D10 acceptance -----------------------------------------------------

  it("AG1: the advisor captures, the Premium Broker closes; the agreement stays the advisor's", async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const { agreement, serial } = await capture(s);
      expect(
        (await one<{ status: string }>(tx, `SELECT status::text FROM listings WHERE id = $1`, [s.listing])).status,
      ).toBe('reserved');

      const deal = await close(w.broker, s.offer, serial);
      expect(
        await one<Record<string, unknown>>(
          tx,
          `SELECT status::text, agreement_id FROM agreement_codes WHERE serial_number = $1`,
          [serial],
        ),
      ).toEqual({ status: 'consumed_on_deal', agreement_id: agreement });
      expect(
        await one<Record<string, unknown>>(tx, `SELECT filled_by_id, transaction_id FROM agreements WHERE id = $1`, [agreement]),
      ).toEqual({ filled_by_id: w.advisor, transaction_id: deal.transaction_id });
      expect(
        await one<Record<string, unknown>>(
          tx,
          `SELECT executed_by_id, tenant_confirmation_status::text AS tcs, offer_id FROM listing_transactions WHERE id = $1`,
          [deal.transaction_id],
        ),
      ).toEqual({ executed_by_id: w.broker, tcs: 'pending', offer_id: s.offer });
      expect(
        (await one<{ current_advisor_id: string }>(tx, `SELECT current_advisor_id FROM property_requirements WHERE id = $1`, [s.requirement])).current_advisor_id,
      ).toBe(w.advisor);
      const events = await tx.query(`SELECT type::text FROM agreement_events WHERE agreement_id = $1`, [agreement]);
      expect(events.rows.map((e) => e.type)).toEqual(expect.arrayContaining(['code_bound', 'code_consumed']));
    });
    expect(r).toEqual({ ok: true });
  });

  it("AG2: the SubCity Admin captures on a Premium Broker's listing and the broker closes (it deadlocked before)", async () => {
    const r = await attempt(tx, async () => {
      // The SubCity Admin executed the showing, which makes them a capturer for the offer.
      const s = await scenario(w.broker, { executor: w.subAdmin });
      const { serial } = await capture(s, { by: w.subAdmin });
      const deal = await close(w.broker, s.offer, serial);
      expect(deal.transaction_id).toBeTruthy();
    });
    expect(r).toEqual({ ok: true });
  });

  it('AG3: with no broker and no SubCity Admin the City Admin is the designated closer of an advisor-captured agreement', async () => {
    const r = await attempt(tx, async () => {
      // A sub-city with no SubCity Admin: the cascade falls through to the City Admin.
      const sub2 = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub 2') RETURNING id`, [w.city]);
      const s = await scenario(null, { sub: sub2 });
      const { agreement, serial } = await capture(s);
      expect(
        await one<Record<string, unknown>>(
          tx,
          `SELECT status::text, agreement_id FROM agreement_codes WHERE serial_number = $1`,
          [serial],
        ),
      ).toEqual({ status: 'bound_to_agreement', agreement_id: agreement });
      expect((await one<{ c: string }>(tx, `SELECT _designated_closer($1) AS c`, [s.listing])).c).toBe(w.cityAdmin);
      // close_broker_deal_v2 is the mobile Premium Broker entry; the City Admin closes through
      // closeListingDeal -> validateAndConsumeAgreementCode, covered in deals.test.ts.
    });
    expect(r).toEqual({ ok: true });
  });

  // ---- negatives ----------------------------------------------------------

  it('an advisor, a SubCity Admin and an unrelated broker calling close_broker_deal_v2 are forbidden', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const { serial } = await capture(s);
      for (const who of [w.advisor, w.subAdmin, w.unrelatedBroker]) {
        expect(await refused(() => close(who, s.offer, serial))).toBe('forbidden');
      }
    });
    expect(r).toEqual({ ok: true });
  });

  it('the closer entering a different serial -> code_mismatch; unknown and voided serials are named', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      await capture(s);
      const other = await code(w.advisor);
      expect(await refused(() => close(w.broker, s.offer, other))).toBe('code_mismatch');
      expect(await refused(() => close(w.broker, s.offer, 'NO-SUCH-SERIAL'))).toBe('unknown_code');
      const voided = await code(w.advisor);
      await tx.query(`UPDATE agreement_codes SET status = 'voided' WHERE serial_number = $1`, [voided]);
      expect(await refused(() => close(w.broker, s.offer, voided))).toBe('code_voided');
    });
    expect(r).toEqual({ ok: true });
  });

  it('an unrelated broker calling mark_agreement_tenant_signed -> not_agreement_capturer', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const a = await rpc<{ id: string }>(
        w.advisor,
        `SELECT save_agreement_draft($1, $2::jsonb) AS r`,
        [`draft-neg-${s.offer}`, JSON.stringify({
          offer_id: s.offer, owner_name: 'O', owner_phone: '1', tenant_name: 'T', tenant_phone: '2', agreed_amount: '10000',
        })],
      );
      expect(
        await refused(() => rpc(w.unrelatedBroker, `SELECT mark_agreement_tenant_signed($1, now()) AS r`, [a.id])),
      ).toBe('not_agreement_capturer');
    });
    expect(r).toEqual({ ok: true });
  });

  it('reusing a consumed code -> code_already_consumed', async () => {
    const r = await attempt(tx, async () => {
      const s1 = await scenario();
      const { serial } = await capture(s1);
      await close(w.broker, s1.offer, serial);
      const s2 = await scenario();
      await capture(s2);
      expect(await refused(() => close(w.broker, s2.offer, serial))).toBe('code_already_consumed');
    });
    expect(r).toEqual({ ok: true });
  });

  it('a draft whose client_draft_id belongs to someone else cannot be taken over', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const payload = JSON.stringify({
        offer_id: s.offer, owner_name: 'O', owner_phone: '1', tenant_name: 'T', tenant_phone: '2', agreed_amount: '10000',
      });
      const draftId = `draft-hijack-${s.offer}`;
      await rpc(w.advisor, `SELECT save_agreement_draft($1, $2::jsonb) AS r`, [draftId, payload]);
      expect(
        await refused(() => rpc(w.unrelatedBroker, `SELECT save_agreement_draft($1, $2::jsonb) AS r`, [draftId, payload])),
      ).toBe('not_agreement_capturer');
    });
    expect(r).toEqual({ ok: true });
  });

  it('close before the photograph -> agreement_not_ready; a backup-queued offer -> offer_not_accepted', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const serial = await code(w.advisor);
      expect(await refused(() => close(w.broker, s.offer, serial))).toBe('agreement_not_ready');
      await tx.query(`UPDATE offers SET backup_queued_at = now() WHERE id = $1`, [s.offer]);
      expect(await refused(() => close(w.broker, s.offer, serial))).toBe('offer_not_accepted');
    });
    expect(r).toEqual({ ok: true });
  });

  it("compat window: the 3-arg photo leaves the code unbound; the close binds it only for the form's own custodian", async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const { serial, agreement } = await capture(s, { fourArg: false });
      // capture() allocated the code to the advisor but the 3-arg photo did not bind it.
      expect(
        (await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM agreement_codes WHERE agreement_id = $1`, [agreement])).n,
      ).toBe('0');
      const brokers = await code(w.broker);
      expect(await refused(() => close(w.broker, s.offer, brokers))).toBe('wrong_owner');
      const deal = await close(w.broker, s.offer, serial);
      expect(deal.transaction_id).toBeTruthy();
    });
    expect(r).toEqual({ ok: true });
  });

  it('_require_scheduler is gone; _resolve_lead_offer is not callable by anon / authenticated', async () => {
    expect((await one<{ ok: boolean }>(tx, `SELECT to_regproc('public._require_scheduler') IS NULL AS ok`)).ok).toBe(true);
    const grants = await tx.query(
      `SELECT r.rolname FROM pg_roles r
        WHERE r.rolname IN ('anon', 'authenticated')
          AND has_function_privilege(r.rolname, 'public._resolve_lead_offer(uuid, uuid)', 'EXECUTE')`,
    );
    expect(grants.rows).toEqual([]);
  });
});
