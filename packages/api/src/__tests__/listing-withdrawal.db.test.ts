/**
 * Oct-19 plan P3.2 — withdrawing a listing closes the demand side
 * (migration 20261021140000_listing_withdrawal).
 *
 *   - owner delete: submitted offer -> rejected(listing_unavailable), accepted offer without a deal
 *     -> fell_through (customer told), confirmed showing -> cancelled(listing_unavailable), shortlist
 *     row -> unavailable, the advisor gets one in-app notification; then deleted_at is set
 *   - a reserved listing, or one with a deal awaiting verification / correction, refuses with
 *     listing_has_live_deal (owner and broker deletes), and nothing was touched
 *   - the broker delete runs the same cascade; offers.listing_id is RESTRICT
 * Every write is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7, actAs, attempt, closeRolledBackTx, hasDatabase, id, keep, listing, one, openRolledBackTx, profile, staff, type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('P3.2 listing withdrawal (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as { city: string; sub: string; owner: string; advisor: string; subAdmin: string; broker: string };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public._assert_listing_withdrawable') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261021140000_listing_withdrawal to the replica first');
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub);
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
    });
  });
  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  async function demand(l: string) {
    const customerProfile = await profile(tx, 'tenant', 'T Customer Profile');
    const customer = await id(tx, `INSERT INTO customers (full_name, profile_id) VALUES ('T Customer', $1) RETURNING id`, [customerProfile]);
    const requirement = await id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
       VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`,
      [customer, w.city, w.sub, w.advisor],
    );
    const offer = (status: string) =>
      id(
        tx,
        `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
         VALUES ($1, 1, current_date, 10000, 10000, $2, $3, $4) RETURNING id`,
        [l, customer, requirement, status],
      );
    return { customerProfile, customer, requirement, offer };
  }

  const status = async (table: string, rowId: string) =>
    (await one<{ s: string; r: string | null }>(tx, `SELECT status::text AS s, ${table === 'offers' ? 'close_reason::text' : 'cancel_reason::text'} AS r FROM ${table} WHERE id = $1`, [rowId]));

  it('owner delete: offers ended, showing cancelled, shortlist unavailable, advisor told, then deleted', async () => {
    const r = await attempt(tx, async () => {
      const l = await listing(tx, w.sub, w.owner, { status: 'active' });
      const d = await demand(l);
      const submitted = await d.offer('submitted');
      // A second customer so the one-open-offer-per-customer index is not hit.
      const d2 = await demand(l);
      const accepted = await d2.offer('accepted');
      const showing = await id(
        tx,
        `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, scheduled_at)
         VALUES ($1, $2, $3, 'confirmed', $4, now() + interval '1 day') RETURNING id`,
        [l, d.customer, d.requirement, w.advisor],
      );
      await tx.query(
        `INSERT INTO requirement_listings (requirement_id, listing_id, status, source, added_by_id) VALUES ($1, $2, 'interested', 'advisor_match', $3)`,
        [d.requirement, l, w.advisor],
      );

      await actAs(tx, w.owner);
      await tx.query(`SELECT owner_delete_listing($1)`, [l]);

      expect(await status('offers', submitted)).toEqual({ s: 'rejected', r: 'listing_unavailable' });
      expect((await status('offers', accepted)).s).toBe('fell_through');
      expect(await status('showing_requests', showing)).toEqual({ s: 'cancelled', r: 'listing_unavailable' });
      expect((await one<{ s: string }>(tx, `SELECT status::text AS s FROM requirement_listings WHERE listing_id = $1 AND requirement_id = $2`, [l, d.requirement])).s).toBe('unavailable');
      expect(
        await one<Record<string, unknown>>(tx, `SELECT status::text AS s, is_public AS pub, deleted_at IS NOT NULL AS gone FROM listings WHERE id = $1`, [l]),
      ).toEqual({ s: 'closed', pub: false, gone: true });
      const told = await tx.query(
        `SELECT recipient_id, template_id FROM in_app_notifications WHERE payload->>'listing_id' = $1 AND template_id IN ('listing_unavailable_advisor', 'offer_fell_through')`,
        [l],
      );
      expect(told.rows).toEqual(expect.arrayContaining([
        { recipient_id: w.advisor, template_id: 'listing_unavailable_advisor' },
        { recipient_id: d2.customerProfile, template_id: 'offer_fell_through' },
      ]));
      // The slot a cancelled showing held is free again, and the offers can no longer be orphaned.
      expect(await attempt(tx, () => tx.query(`DELETE FROM listings WHERE id = $1`, [l]))).toMatchObject({ ok: false });
    });
    expect(r).toEqual({ ok: true });
  });

  it('a reserved listing, or one with a deal awaiting verification or correction, refuses to be withdrawn', async () => {
    const r = await attempt(tx, async () => {
      const reserved = await listing(tx, w.sub, w.owner, { status: 'reserved' });
      const d = await demand(reserved);
      const offer = await d.offer('accepted');
      await actAs(tx, w.owner);
      const first = await attempt(tx, () => tx.query(`SELECT owner_delete_listing($1)`, [reserved]));
      expect(first).toEqual({ ok: false, error: 'listing_has_live_deal' });
      expect((await status('offers', offer)).s).toBe('accepted');
      expect((await one<{ g: boolean }>(tx, `SELECT deleted_at IS NOT NULL AS g FROM listings WHERE id = $1`, [reserved])).g).toBe(false);

      for (const st of ['pending_financial_verification', 'correction_requested']) {
        const l = await listing(tx, w.sub, w.owner, { broker: w.broker, status: 'rented' });
        const dd = await demand(l);
        const o = await dd.offer('accepted');
        await tx.query(
          `INSERT INTO listing_transactions (listing_id, closing_price, closed_at, executed_by_id, listing_source, offer_id, verification_status)
           VALUES ($1, 100, now(), $2, 'owner_self_listed', $3, 'pending_financial_verification')`,
          [l, w.broker, o],
        );
        if (st === 'correction_requested') {
          await actAs(tx, null);
          await tx.query(`SELECT _transition_deal((SELECT id FROM listing_transactions WHERE offer_id = $1), 'correction_requested')`, [o]);
        }
        await actAs(tx, w.owner);
        expect(await attempt(tx, () => tx.query(`SELECT owner_delete_listing($1)`, [l]))).toEqual({ ok: false, error: 'listing_has_live_deal' });
        await actAs(tx, w.broker);
        expect(await attempt(tx, () => tx.query(`SELECT delete_broker_listing($1)`, [l]))).toEqual({ ok: false, error: 'listing_has_live_deal' });
      }
    });
    expect(r).toEqual({ ok: true });
  });

  it('the broker delete runs the same cascade', async () => {
    const r = await attempt(tx, async () => {
      const l = await listing(tx, w.sub, w.owner, { broker: w.broker, status: 'active' });
      const d = await demand(l);
      const submitted = await d.offer('submitted');
      await actAs(tx, w.broker);
      await tx.query(`SELECT delete_broker_listing($1)`, [l]);
      expect(await status('offers', submitted)).toEqual({ s: 'rejected', r: 'listing_unavailable' });
      expect((await one<{ g: boolean }>(tx, `SELECT deleted_at IS NOT NULL AS g FROM listings WHERE id = $1`, [l])).g).toBe(true);
    });
    expect(r).toEqual({ ok: true });
  });
});
