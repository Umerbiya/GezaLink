/**
 * Partner-app Phase 4.2 — the deal / agreement / schedule reads keyed by offer
 * (docs/new/implementation_plan/stage-4.md §4.2; migration
 * 20261007100000_workflow_partner_offer_keyed).
 *
 *
 * Needs a database (see db-harness.ts) with the migration applied. Every write is rolled back.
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

describeDb('Phase 4.2 offer-keyed partner reads (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string; owner: string; advisor: string; subAdmin: string;
    broker: string; unrelatedBroker: string; superAdmin: string; batch: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public.get_offer_agreement') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261007100000_workflow_partner_offer_keyed to the replica first');

    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub);
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.unrelatedBroker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.superAdmin = await profile(tx, 'super_admin');
      w.batch = await id(
        tx,
        `INSERT INTO agreement_code_batches (city_id, prefix, quantity, issued_by_id) VALUES ($1, 'P', 50, $2) RETURNING id`,
        [w.city, w.superAdmin],
      );
      await tx.query(
        `INSERT INTO commission_rules (city_id, contract_type, listing_source, total_commission_pct, company_pct,
                                       city_pct, subcity_pct, broker_pct, effective_from, created_by_id)
         VALUES ($1, 'rental', 'owner_self_listed', 0.05, 0.4, 0.2, 0.2, 0.2, now() - interval '1 day', $2)`,
        [w.city, w.superAdmin],
      );
      await tx.query(
        `INSERT INTO company_payment_accounts (city_id, kind, provider_name, account_name, account_number, is_active, sort_order)
         VALUES ($1, 'bank', 'T Bank', 'GezaLink', '1000', true, 1),
                ($1, 'wallet', 'T Wallet', 'GezaLink', '0911', true, 2),
                ($1, 'bank', 'T Closed Bank', 'GezaLink', '9999', false, 3)`,
        [w.city],
      );
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const rpc = async <T = Record<string, unknown>>(who: string, sql: string, params: unknown[] = []): Promise<T> => {
    await actAs(tx, who);
    const { rows } = await tx.query(sql, params);
    return rows[0].r as T;
  };

  async function refused(fn: () => Promise<unknown>): Promise<string> {
    const r = await attempt(tx, fn);
    if (r.ok) throw new Error('expected the call to be refused');
    return r.error;
  }

  /** A brokered listing, a live requirement owned by the advisor, and an offer in `state`. */
  async function offerOn(state = 'accepted', backup = false) {
    const l = await listing(tx, w.sub, w.owner, { broker: w.broker, status: 'under_offer' });
    const customer = await id(tx, `INSERT INTO customers (full_name) VALUES ('Sara Tesfaye') RETURNING id`);
    const requirement = await id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
       VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`,
      [customer, w.city, w.sub, w.advisor],
    );
    const offer = await id(
      tx,
      `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status, backup_queued_at)
       VALUES ($1, 1, current_date, 10000, 10000, $2, $3, $4::"OfferStatus", CASE WHEN $5::boolean THEN now() END) RETURNING id`,
      [l, customer, requirement, state, backup],
    );
    return { listing: l, customer, requirement, offer };
  }

  // ---- payment accounts + commission preview ------------------------------

  it('list_deal_payment_accounts_v2: the listing city’s active accounts, for the listing’s own broker', async () => {
    const r = await attempt(tx, async () => {
      const s = await offerOn();
      const rows = await rpc<{ provider_name: string }[]>(w.broker, `SELECT list_deal_payment_accounts_v2($1) AS r`, [s.offer]);
      expect(rows.map((a) => a.provider_name).sort()).toEqual(['T Bank', 'T Wallet']);
      expect(await refused(() => rpc(w.unrelatedBroker, `SELECT list_deal_payment_accounts_v2($1) AS r`, [s.offer]))).toBe('not_found');
    });
    expect(r).toEqual({ ok: true });
  });

  it('get_deal_commission_preview_v2: the city rule applied to the price', async () => {
    const r = await attempt(tx, async () => {
      const s = await offerOn();
      const p = await rpc<{ total_commission: string; total_commission_pct: number }>(
        w.broker, `SELECT get_deal_commission_preview_v2($1, 12000, 'rental') AS r`, [s.offer],
      );
      expect(p.total_commission).toBe('600.00');
      expect(Number(p.total_commission_pct)).toBeCloseTo(0.05);
      expect(await refused(() => rpc(w.broker, `SELECT get_deal_commission_preview_v2($1, 0, 'rental') AS r`, [s.offer]))).toBe('invalid_input');
      expect(await refused(() => rpc(w.unrelatedBroker, `SELECT get_deal_commission_preview_v2($1, 12000, 'rental') AS r`, [s.offer]))).toBe('forbidden');
    });
    expect(r).toEqual({ ok: true });
  });

  // ---- get_offer_agreement ------------------------------------------------

  it('get_offer_agreement: capturer and closer see the state; the serial is never returned; strangers are refused', async () => {
    const r = await attempt(tx, async () => {
      const s = await offerOn();

      // Before any draft: both the advisor (capturer) and the broker (closer) see "no agreement yet".
      const none = await rpc<{ is_closer: boolean; agreement: unknown }>(w.advisor, `SELECT get_offer_agreement($1) AS r`, [s.offer]);
      expect(none).toEqual({ offer_id: s.offer, is_closer: false, agreement: null });
      expect((await rpc<{ is_closer: boolean }>(w.broker, `SELECT get_offer_agreement($1) AS r`, [s.offer])).is_closer).toBe(true);

      const a = await rpc<{ id: string }>(
        w.advisor,
        `SELECT save_agreement_draft($1, $2::jsonb) AS r`,
        [`d-${s.offer}`, JSON.stringify({
          offer_id: s.offer, owner_name: 'O', owner_phone: '+251911000002',
          tenant_name: 'T', tenant_phone: '+251911000001', agreed_amount: '10000',
        })],
      );
      await rpc(w.advisor, `SELECT mark_agreement_tenant_signed($1, now()) AS r`, [a.id]);
      await rpc(w.advisor, `SELECT mark_agreement_owner_signed($1, now()) AS r`, [a.id]);
      const serial = `P-${Date.now()}`;
      await tx.query(
        `INSERT INTO agreement_codes (batch_id, serial_number, status, allocated_to_id, allocated_at)
         VALUES ($1, $2, 'allocated_to_actor', $3, now())`,
        [w.batch, serial, w.advisor],
      );
      await rpc(w.advisor, `SELECT register_agreement_photo($1, 'agreements/x.jpg', 'h', $2) AS r`, [a.id, serial]);

      const forAdvisor = await rpc<{ agreement: Record<string, unknown> }>(w.advisor, `SELECT get_offer_agreement($1) AS r`, [s.offer]);
      expect(forAdvisor.agreement).toMatchObject({
        id: a.id, status: 'photo_uploaded', filled_by_me: true, filled_by_name: 'T Advisor',
        photo_uploaded: true, code_bound: true, closed: false,
      });
      const forBroker = await rpc<{ is_closer: boolean; agreement: Record<string, unknown> }>(w.broker, `SELECT get_offer_agreement($1) AS r`, [s.offer]);
      expect(forBroker.is_closer).toBe(true);
      expect(forBroker.agreement).toMatchObject({ filled_by_me: false, code_bound: true });

      // The serial must never come back: the closer re-enters it from the physical form.
      expect(JSON.stringify([forAdvisor, forBroker])).not.toContain(serial);

      expect(await refused(() => rpc(w.unrelatedBroker, `SELECT get_offer_agreement($1) AS r`, [s.offer]))).toBe('not_agreement_capturer');
    });
    expect(r).toEqual({ ok: true });
  });

  it('get_offer_agreement: an offer that is not accepted is offer_not_accepted; a missing one offer_not_found', async () => {
    const r = await attempt(tx, async () => {
      const open = await offerOn('submitted');
      expect(await refused(() => rpc(w.broker, `SELECT get_offer_agreement($1) AS r`, [open.offer]))).toBe('offer_not_accepted');
      const backup = await offerOn('accepted', true);
      expect(await refused(() => rpc(w.broker, `SELECT get_offer_agreement($1) AS r`, [backup.offer]))).toBe('offer_not_accepted');
      expect(
        await refused(() => rpc(w.broker, `SELECT get_offer_agreement('00000000-0000-0000-0000-000000000000') AS r`)),
      ).toBe('offer_not_found');
    });
    expect(r).toEqual({ ok: true });
  });

  // ---- get_broker_showing / list_broker_slots -----------------------------

  /** A showing of the offer's requirement on its listing, assigned to `executor`, in progress. */
  async function showingFor(s: { listing: string; customer: string; requirement: string }, executor: string) {
    const showing = await id(
      tx,
      `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, scheduled_at)
       VALUES ($1, $2, $3, 'confirmed', $4, now() + interval '1 day') RETURNING id`,
      [s.listing, s.customer, s.requirement, executor],
    );
    await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [showing, executor]);
    return showing;
  }

  it('get_broker_showing: accepted_offer_id names the requirement’s accepted offer, including for a non-broker executor', async () => {
    const r = await attempt(tx, async () => {
      const s = await offerOn();
      const showing = await showingFor(s, w.advisor);
      const v = await rpc<{ accepted_offer_id: string | null }>(w.advisor, `SELECT get_broker_showing($1) AS r`, [showing]);
      expect(v.accepted_offer_id).toBe(s.offer);

      // A backup-queued offer is not the one an agreement would be filled for.
      await tx.query(`UPDATE offers SET backup_queued_at = now() WHERE id = $1`, [s.offer]);
      const w2 = await rpc<{ accepted_offer_id: string | null }>(w.advisor, `SELECT get_broker_showing($1) AS r`, [showing]);
      expect(w2.accepted_offer_id).toBeNull();
    });
    expect(r).toEqual({ ok: true });
  });

  it('list_broker_slots: customer first name, phone only after the OTP, no lead_ref, one status key (no _v2 copy)', async () => {
    const r = await attempt(tx, async () => {
      const s = await offerOn();
      await tx.query(
        `INSERT INTO customer_contacts (customer_id, kind, value, is_primary) VALUES ($1, 'phone', '+251911234567', true)`,
        [s.customer],
      );
      const showing = await showingFor(s, w.broker);
      await tx.query(
        `INSERT INTO calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
         SELECT $1, 'showing_scheduled', b.start_at, b.end_at, $2 FROM public._slot_bounds(current_date + 30, 1) b`,
        [w.broker, showing],
      );

      const read = async () =>
        (await rpc<Record<string, unknown>[]>(
          w.broker, `SELECT list_broker_slots(current_date + 30, current_date + 30) AS r`,
        )).find((x) => x.showing_request_id === showing)!;

      const before = await read();
      expect(before).toMatchObject({ tenant_name: 'Sara', tenant_phone: null, showing_status: 'in_progress' });
      expect(before).not.toHaveProperty('showing_status_v2');
      expect('lead_ref' in before).toBe(false);

      await tx.query(`UPDATE showing_requests SET code_verified_at = now() WHERE id = $1`, [showing]);
      expect((await read()).tenant_phone).toBe('+251911234567');
    });
    expect(r).toEqual({ ok: true });
  });
});
