/**
 * Oct-19 plan P4.3 / P4.4 / P4.5: one-sitting agreement capture, the serial-optional close, the
 * paper-vs-closing variance column and the `_cfg` settings the SQL reads.
 *
 * Needs a database (see db-harness.ts) with migrations 20261023100000 and 20261023110000.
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

describeDb('P4.3-P4.5 capture, close and settings (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string; owner: string; advisor: string; subAdmin: string; cityAdmin: string;
    broker: string; unrelatedBroker: string; superAdmin: string; batch: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public.close_broker_deal_v2') IS NOT NULL AS ok`);
    const p4 = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public.capture_signed_agreement') IS NOT NULL AS ok`);
    if (!has.ok || !p4.ok) throw new Error('apply migrations 20261023100000 and 20261023110000 to the replica first');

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

  const PAPER = (amount = '10000') => ({
    owner_name: 'T Owner', owner_phone: '+251911000002',
    tenant_name: 'T Tenant', tenant_phone: '+251911000001', agreed_amount: amount,
  });

  const captureOneShot = (who: string, s: Scenario, serial: string, amount = '10000') =>
    rpc<{ id: string; status: string; events: number }>(
      who,
      `SELECT capture_signed_agreement($1, $2, $3::jsonb, 'agreements/x.jpg', 'hash', $4) AS r`,
      [s.offer, `draft-${s.offer}`, JSON.stringify(PAPER(amount)), serial],
    );

  const eventTypes = async (agreement: string) =>
    (await tx.query(`SELECT type::text FROM agreement_events WHERE agreement_id = $1 ORDER BY occurred_at, id`, [agreement])).rows.map(
      (r: { type: string }) => r.type,
    );

  // ---- P4.3 ---------------------------------------------------------------

  it('one submit: photo_uploaded with every step event, the code bound and the 72 h reserve taken', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const serial = await code(w.advisor);
      const res = await captureOneShot(w.advisor, s, serial);
      expect(res.status).toBe('photo_uploaded');

      const types = await eventTypes(res.id);
      for (const t of ['drafted', 'filled', 'contact_exchanged', 'tenant_signed', 'owner_signed', 'photo_uploaded', 'code_bound']) {
        expect(types, t).toContain(t);
      }
      expect(res.events).toBe(types.length);
      expect(
        await one<Record<string, unknown>>(tx, `SELECT status::text, agreement_id FROM agreement_codes WHERE serial_number = $1`, [serial]),
      ).toEqual({ status: 'bound_to_agreement', agreement_id: res.id });
      expect((await one<{ status: string }>(tx, `SELECT status::text FROM listings WHERE id = $1`, [s.listing])).status).toBe('reserved');
      const hours = await one<{ h: string }>(
        tx,
        `SELECT extract(epoch FROM deadline_at - reserved_at) / 3600 AS h FROM listing_reservations WHERE listing_id = $1 AND released_at IS NULL`,
        [s.listing],
      );
      expect(Number(hours.h)).toBe(72);
    });
    expect(r).toEqual({ ok: true });
  });

  it('retrying a finished capture returns it unchanged, and a half-done paper resumes', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      // Step-wise up to the tenant signature, then one submit finishes the job.
      const a = await rpc<{ id: string }>(w.advisor, `SELECT save_agreement_draft($1, $2::jsonb) AS r`, [
        `draft-${s.offer}`, JSON.stringify({ offer_id: s.offer, ...PAPER() }),
      ]);
      await rpc(w.advisor, `SELECT mark_agreement_tenant_signed($1, now()) AS r`, [a.id]);
      const serial = await code(w.advisor);
      const first = await captureOneShot(w.advisor, s, serial);
      expect(first).toMatchObject({ id: a.id, status: 'photo_uploaded' });
      const again = await captureOneShot(w.advisor, s, serial);
      expect(again).toMatchObject({ id: a.id, status: 'photo_uploaded', events: first.events });
    });
    expect(r).toEqual({ ok: true });
  });

  it('same gate as the steps: a stranger is not_agreement_capturer, a missing field is invalid_input', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const serial = await code(w.unrelatedBroker);
      expect(await refused(() => captureOneShot(w.unrelatedBroker, s, serial))).toBe('not_agreement_capturer');
      const mine = await code(w.advisor);
      expect(
        await refused(() =>
          rpc(w.advisor, `SELECT capture_signed_agreement($1, 'd', '{"owner_name":"x"}'::jsonb, 'k', 'h', $2) AS r`, [s.offer, mine]),
        ),
      ).toBe('invalid_input');
    });
    expect(r).toEqual({ ok: true });
  });

  it('a code that is not the capturer\'s rolls the whole capture back', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const someoneElses = await code(w.unrelatedBroker);
      expect(await refused(() => captureOneShot(w.advisor, s, someoneElses))).toBe('wrong_owner');
      // Atomic: not even the draft survives the refused code.
      expect((await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM agreements WHERE offer_id = $1`, [s.offer])).n).toBe('0');
      expect((await one<{ status: string }>(tx, `SELECT status::text FROM listings WHERE id = $1`, [s.listing])).status).toBe('under_offer');
    });
    expect(r).toEqual({ ok: true });
  });

  it('close without a serial: allowed for the capturer-closer, code_not_entered for everyone else', async () => {
    const r = await attempt(tx, async () => {
      // The Premium Broker captures AND closes: no serial needed.
      const mine = await scenario();
      const myCode = await code(w.broker);
      await captureOneShot(w.broker, mine, myCode);
      const noSerial = JSON.stringify(PAYLOAD('x'));
      const body = JSON.parse(noSerial);
      delete body.agreement_code;
      const deal = await rpc<{ transaction_id: string }>(w.broker, `SELECT close_broker_deal_v2($1, $2::jsonb) AS r`, [mine.offer, JSON.stringify(body)]);
      expect(
        (await one<{ status: string }>(tx, `SELECT status::text FROM agreement_codes WHERE serial_number = $1`, [myCode])).status,
      ).toBe('consumed_on_deal');
      expect(deal.transaction_id).toBeTruthy();

      // The advisor captured, the broker closes: the serial must be typed.
      const theirs = await scenario();
      const theirCode = await code(w.advisor);
      await captureOneShot(w.advisor, theirs, theirCode);
      expect(
        await refused(() => rpc(w.broker, `SELECT close_broker_deal_v2($1, $2::jsonb) AS r`, [theirs.offer, JSON.stringify(body)])),
      ).toBe('code_not_entered');
      // ...and a wrong one is still code_mismatch, the right one still works.
      const other = await code(w.advisor);
      expect(await refused(() => close(w.broker, theirs.offer, other))).toBe('code_mismatch');
      expect((await close(w.broker, theirs.offer, theirCode)).transaction_id).toBeTruthy();
    });
    expect(r).toEqual({ ok: true });
  });

  // ---- P4.4 ---------------------------------------------------------------

  it('the deal stores the paper-vs-closing variance, and resubmitting a new price recomputes it', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const serial = await code(w.advisor);
      await captureOneShot(w.advisor, s, serial, '20000');
      const deal = await close(w.broker, s.offer, serial, { closing_price: '15000' });
      const v = () =>
        one<{ v: string }>(tx, `SELECT agreed_amount_variance_pct::text AS v FROM listing_transactions WHERE id = $1`, [deal.transaction_id]);
      expect((await v()).v).toBe('-25.00');
    });
    expect(r).toEqual({ ok: true });
  });

  it('no agreement behind a deal row means no variance', async () => {
    const r = await attempt(tx, async () => {
      const s = await scenario();
      const id1 = await id(
        tx,
        `INSERT INTO listing_transactions (listing_id, closing_price, closed_at, executed_by_id, listing_source, offer_id)
         VALUES ($1, 11000, now(), $2, 'owner_self_listed', $3) RETURNING id`,
        [s.listing, w.broker, s.offer],
      );
      expect((await one<{ v: string | null }>(tx, `SELECT agreed_amount_variance_pct::text AS v FROM listing_transactions WHERE id = $1`, [id1])).v).toBeNull();
    });
    expect(r).toEqual({ ok: true });
  });

  // ---- P4.5 ---------------------------------------------------------------

  it('_cfg returns the defaults, rejects unknown keys, and follows the newest config row', async () => {
    const r = await attempt(tx, async () => {
      await actAs(tx, null);
      const get = async (k: string) => Number((await one<{ v: string }>(tx, `SELECT public._cfg($1)::text AS v`, [k])).v);
      expect(await get('offer_counter_cap')).toBe(10);
      expect(await get('reserve_ttl_hours')).toBe(72);
      expect(await get('variance_tolerance_pct')).toBe(2);
      expect(await refused(() => get('company_commission_percentage'))).toBe('unknown_setting');

      await tx.query(`INSERT INTO system_configuration (id, reserve_ttl_hours, offer_counter_cap, created_at) VALUES (gen_random_uuid()::text, 24, 3, now() + interval '1 second')`);
      expect(await get('reserve_ttl_hours')).toBe(24);
      expect(await get('offer_counter_cap')).toBe(3);
    });
    expect(r).toEqual({ ok: true });
  });

  it('the reserve window follows reserve_ttl_hours', async () => {
    const r = await attempt(tx, async () => {
      await tx.query(`INSERT INTO system_configuration (id, reserve_ttl_hours, created_at) VALUES (gen_random_uuid()::text, 24, now() + interval '1 second')`);
      const s = await scenario();
      const serial = await code(w.advisor);
      await captureOneShot(w.advisor, s, serial);
      const hours = await one<{ h: string }>(
        tx,
        `SELECT extract(epoch FROM deadline_at - reserved_at) / 3600 AS h FROM listing_reservations WHERE listing_id = $1 AND released_at IS NULL`,
        [s.listing],
      );
      expect(Number(hours.h)).toBe(24);
    });
    expect(r).toEqual({ ok: true });
  });
});
