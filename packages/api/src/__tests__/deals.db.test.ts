/**
 * Workflow rewrite, Phase 2.8 — deals and the agreement-code boundary
 * (docs/new/implementation_plan/stage-2.md §Phase 2.8, `deals.db.test.ts`).
 *
 * Drives the real RPCs end to end (save_agreement_draft, mark_agreement_*_signed,
 * register_agreement_photo, close_broker_deal_v2) as the actors the acceptance
 * criteria name, and the TS finance half (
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
      `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
       VALUES ($1, 1, current_date, 10000, 10000, $2, $3, 'accepted') RETURNING id`,
      [l, customer, requirement],
    );
    const showing = await id(
      tx,
      `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, scheduled_at)
       VALUES ($1, $2, $3, 'confirmed', $4, now() + interval '1 day') RETURNING id`,
      [l, customer, requirement, opts.executor ?? w.advisor],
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
  async function capture(s: Scenario, opts: { by?: string } = {}) {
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
    await rpc(by, `SELECT register_agreement_photo($1, 'agreements/x.jpg', 'hash', $2) AS r`, [a.id, serial]);
    return { agreement: a.id, serial };
  }

  /** The error message of a call that must fail (the savepoint keeps the transaction usable). */
  async function refused(fn: () => Promise<unknown>): Promise<string> {
    const r = await attempt(tx, fn);
    if (r.ok) throw new Error('expected the call to be refused');
    return r.error;
  }

  const close = (who: string, offer: string, serial: string, extra: Record<string, unknown> = {}) =>
    rpc<{ transaction_id: string; tenant_confirmation_required: boolean }>(who, `SELECT close_broker_deal_v2($1, $2::jsonb) AS r`, [
      offer, JSON.stringify(PAYLOAD(serial, extra)),
    ]);

  // ---- the deal test ------------------------------------------------------

  it('close -> verify: requirement fulfilled, customer active, siblings withdrawn, the listing can be dealt again', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const sibling = await id(
        tx,
        `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
         VALUES ($1, 1, current_date, 9000, 9000, $2, $3, 'submitted') RETURNING id`,
        [s.listing, s.customer, s.requirement],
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
        (await one<{ status: string }>(tx, `SELECT status::text FROM offers WHERE id = $1`, [sibling])).status,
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

      // P1.3: there is one close implementation, and the City Admin fallback closer
      // uses it too (the portal calls this same function as the signed-in user).
      // Lease dates are given: a City Admin has no SubCity Admin profile, which used
      // to violate fk_lease_closing_subcity_admin in the TS path (audit E3).
      const deal = await close(w.cityAdmin, s.offer, serial, {
        lease_start: '2026-11-01', lease_end: '2027-11-01', showing_request_id: s.showing,
      });
      expect(
        await one<Record<string, unknown>>(
          tx,
          `SELECT t.tenant_confirmation_status::text AS tc, t.executed_by_id AS by,
                  l.status::text AS listing_status, l.expires_at > now() AS fomo_set,
                  (SELECT listing_transaction_id FROM showing_requests WHERE id = $2) AS showing_txn,
                  (SELECT count(*)::int FROM lease_contracts lc
                    WHERE lc.listing_id = l.id AND lc.transaction_id = t.id
                      AND lc.closed_by_id = t.executed_by_id AND lc.customer_id IS NOT NULL
                      AND lc.renewal_due_at = lc.lease_end - interval '60 days') AS leases
             FROM listing_transactions t JOIN listings l ON l.id = t.listing_id
            WHERE t.id = $1`,
          [deal.transaction_id, s.showing],
        ),
      ).toEqual({
        tc: 'not_required', by: w.cityAdmin, listing_status: 'rented', fomo_set: true,
        showing_txn: deal.transaction_id, leases: 1,
      });
    });
    expect(r).toEqual({ ok: true });
  });

  it('P1.3: a premium-broker close needs tenant confirmation; a super_admin may close for support', async () => {
    const r = await attempt(tx, async () => {
      const a = await scenario();
      const ca = await capture(a);
      const byBroker = await close(w.broker, a.offer, ca.serial);
      expect(byBroker).toMatchObject({ tenant_confirmation_required: true });
      expect(
        (await one<{ tc: string }>(tx, `SELECT tenant_confirmation_status::text AS tc FROM listing_transactions WHERE id = $1`, [byBroker.transaction_id])).tc,
      ).toBe('pending');

      const b = await scenario();
      const cb = await capture(b);
      const bySupport = await close(w.superAdmin, b.offer, cb.serial);
      expect(bySupport).toMatchObject({ tenant_confirmation_required: false });
    });
    expect(r).toEqual({ ok: true });
  });

  it('P1.3: a closed or deleted listing is listing_not_closeable; bad lease dates and a foreign showing are refused', async () => {
    const r = await attempt(tx, async () => {
      // A listing already rented (a double submission through another path) cannot close again.
      const s1 = await scenario();
      const c1 = await capture(s1);
      await actAs(tx, null);
      await tx.query(`UPDATE listings SET status = 'rented' WHERE id = $1`, [s1.listing]);
      expect(await refused(() => close(w.broker, s1.offer, c1.serial))).toBe('listing_not_closeable');

      const s3 = await scenario();
      const c3 = await capture(s3);
      expect(
        await refused(() => close(w.broker, s3.offer, c3.serial, { lease_start: '2027-01-01', lease_end: '2026-01-01' })),
      ).toBe('invalid_input');
      const other = await scenario();
      expect(
        await refused(() => close(w.broker, s3.offer, c3.serial, { showing_request_id: other.showing })),
      ).toBe('showing_not_found');

      await actAs(tx, null);
      await tx.query(`UPDATE listings SET deleted_at = now() WHERE id = $1`, [s3.listing]);
      expect(await refused(() => close(w.broker, s3.offer, c3.serial))).toBe('listing_not_closeable');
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

  it('Stage 5.3: the 3-arg photo overload and the lead-keyed compat RPCs are gone; only the 4-arg photo (with a serial) remains', async () => {
    const gone = await tx.query<{ sig: string }>(
      `SELECT to_regprocedure(x)::text AS sig FROM unnest(ARRAY[
         'public.register_agreement_photo(uuid, text, text)',
         'public.close_broker_deal(uuid, jsonb)',
         'public.list_deal_payment_accounts(uuid)',
         'public.get_deal_commission_preview(uuid, numeric, text)']) AS x`,
    );
    expect(gone.rows.map((r) => r.sig)).toEqual([null, null, null, null]);
    expect((await one<{ ok: boolean }>(tx, `SELECT to_regprocedure('public.register_agreement_photo(uuid, text, text, text)') IS NOT NULL AS ok`)).ok).toBe(true);
  });

  it('_require_scheduler and the 1.1.0 compat helpers are gone; a lead-keyed draft is invalid_input (P1.5)', async () => {
    const gone = await one<Record<string, boolean>>(
      tx,
      `SELECT to_regproc('public._require_scheduler') IS NULL AS scheduler,
              to_regproc('public._resolve_lead_offer') IS NULL AS lead_offer,
              to_regproc('public._offer_actor_label') IS NULL AS actor_label`,
    );
    expect(gone).toEqual({ scheduler: true, lead_offer: true, actor_label: true });
    const r = await attempt(tx, async () => {
      const s = await scenario();
      expect(
        await refused(() =>
          rpc(w.advisor, `SELECT save_agreement_draft($1, $2::jsonb) AS r`, [
            `lead-${s.offer}`,
            JSON.stringify({ lead_id: s.requirement, listing_id: s.listing, tenant_name: 'T' }),
          ]),
        ),
      ).toBe('invalid_input');
    });
    expect(r).toEqual({ ok: true });
  });

  // ---- P3.1 deal correction / P3.4 lease link --------------------------------

  /** A closed deal, then finance asks for a correction (what finance.ts#requestDealCorrection does). */
  async function dealInCorrection(extra: Record<string, unknown> = {}) {
    const s = await scenario();
    const { serial, agreement } = await capture(s);
    const deal = await close(w.broker, s.offer, serial, extra);
    await actAs(tx, null);
    await tx.query(`SELECT _transition_deal($1, 'correction_requested', 'pending_financial_verification')`, [deal.transaction_id]);
    return { s, serial, agreement, deal: deal.transaction_id };
  }

  it('P3.1: a deal sent back is resubmitted by its closer with a new price, and verified afterwards', async () => {
    const r = await attempt(tx, async () => {
      const { deal } = await dealInCorrection();
      expect(
        await refused(() => rpc(w.unrelatedBroker, `SELECT resubmit_broker_deal($1, '{}'::jsonb) AS r`, [deal])),
      ).toBe('forbidden');
      await rpc(w.broker, `SELECT resubmit_broker_deal($1, $2::jsonb) AS r`, [deal, JSON.stringify({ closing_price: '9000', payment_reference: 'REF-2' })]);
      const t = await one<Record<string, unknown>>(
        tx,
        `SELECT verification_status::text AS st, closing_price::text AS price, payment_reference AS ref,
                total_commission::text AS commission, tenant_confirmation_status::text AS tcs FROM listing_transactions WHERE id = $1`,
        [deal],
      );
      expect(t).toEqual({ st: 'pending_financial_verification', price: '9000.00', ref: 'REF-2', commission: '450.00', tcs: 'pending' });
      // No longer correctable: a second resubmit is refused.
      expect(await refused(() => rpc(w.broker, `SELECT resubmit_broker_deal($1, '{}'::jsonb) AS r`, [deal]))).toBe('deal_not_correctable');
      // Never deal_exists for the resubmit; the price stays immutable outside a correction.
      expect(await refused(() => tx.query(`UPDATE listing_transactions SET closing_price = 1 WHERE id = $1`, [deal]))).toMatch(/immutable/);
    });
    expect(r).toEqual({ ok: true });
  });

  it('P3.1: abandoning reopens the listing, falls the offer through, promotes the backup and voids the code', async () => {
    const r = await attempt(tx, async () => {
      const { s, serial, deal } = await dealInCorrection();
      const backup = await id(
        tx,
        `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status, backup_queued_at)
         VALUES ($1, 1, current_date, 9000, 9000, $2, $3, 'accepted', now()) RETURNING id`,
        [s.listing, s.customer, s.requirement],
      );
      expect(await refused(() => rpc(w.advisor, `SELECT abandon_deal($1, 'x') AS r`, [deal]))).toBe('forbidden');
      expect(await refused(() => rpc(w.broker, `SELECT abandon_deal($1, '  ') AS r`, [deal]))).toBe('reason_required');
      await rpc(w.broker, `SELECT abandon_deal($1, 'tenant walked away') AS r`, [deal]);

      expect(
        await one<Record<string, unknown>>(
          tx,
          `SELECT t.verification_status::text AS deal, t.abandon_reason AS reason, o.status::text AS offer,
                  l.status::text AS listing, l.is_public AS pub,
                  (SELECT backup_queued_at IS NULL FROM offers WHERE id = $3) AS backup_live,
                  (SELECT status::text FROM agreement_codes WHERE serial_number = $2) AS code,
                  (SELECT agreement_id IS NULL FROM agreement_codes WHERE serial_number = $2) AS code_unlinked
             FROM listing_transactions t JOIN offers o ON o.id = t.offer_id JOIN listings l ON l.id = t.listing_id
            WHERE t.id = $1`,
          [deal, serial, backup],
        ),
      ).toEqual({ deal: 'abandoned', reason: 'tenant walked away', offer: 'fell_through', listing: 'active', pub: true, backup_live: true, code: 'voided', code_unlinked: true });
      // The requirement is left live, and the deal cannot be abandoned twice.
      expect((await one<{ s: string }>(tx, `SELECT status::text AS s FROM property_requirements WHERE id = $1`, [s.requirement])).s).toBe('active');
      expect(await refused(() => rpc(w.broker, `SELECT abandon_deal($1, 'again') AS r`, [deal]))).toBe('deal_not_correctable');
    });
    expect(r).toEqual({ ok: true });
  });

  it('P3.4: a rental close by a broker creates a lease linked to the deal and the customer', async () => {
    const r = await attempt(tx, async () => {
      const { s, deal } = await dealInCorrection({ lease_start: '2026-11-01', lease_end: '2027-11-01' });
      expect(
        await one<Record<string, unknown>>(
          tx,
          `SELECT transaction_id, customer_id, closed_by_id FROM lease_contracts WHERE transaction_id = $1`,
          [deal],
        ),
      ).toEqual({ transaction_id: deal, customer_id: s.customer, closed_by_id: w.broker });
      // Resubmitting with new dates moves the same lease; abandoning deactivates it.
      await rpc(w.broker, `SELECT resubmit_broker_deal($1, $2::jsonb) AS r`, [deal, JSON.stringify({ lease_start: '2026-12-01', lease_end: '2027-12-01' })]);
      expect((await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM lease_contracts WHERE transaction_id = $1`, [deal])).n).toBe(1);
      await actAs(tx, null);
      await tx.query(`SELECT _transition_deal($1, 'correction_requested', 'pending_financial_verification')`, [deal]);
      await rpc(w.broker, `SELECT abandon_deal($1, 'cancelled') AS r`, [deal]);
      expect((await one<{ a: boolean }>(tx, `SELECT is_active AS a FROM lease_contracts WHERE transaction_id = $1`, [deal])).a).toBe(false);
    });
    expect(r).toEqual({ ok: true });
  });
});
