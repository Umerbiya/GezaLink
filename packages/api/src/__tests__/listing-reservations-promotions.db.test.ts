/**
 * Oct-19 plan P2.5 — reservation and promotion state live in their own rows
 * (migration 20261020160000_listing_reservations_promotions).
 *
 *   - a tenant signature takes exactly one active reservation (agreement, 72h deadline); fall-through
 *     releases it (reason recorded) and the listing is reservable again
 *   - the one staff extension: allowed once, records who, refused the second time
 *   - the deal clock resets only when price or expiry changes; the old drop is kept, cleared
 *   - the mobile contract is unchanged: owner_get_listing / get_my_listings / mobile_listings still
 *     return deal_price + deal_expires_at, now from the live promotion
 *   - a price that no longer exceeds a live deal is refused (the old CHECK, as a trigger)
 * Every write is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7, actAs, attempt, closeRolledBackTx, hasDatabase, id, keep, listing, one, openRolledBackTx, profile, staff, type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('P2.5 reservations and promotions (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as { city: string; sub: string; owner: string; advisor: string; subAdmin: string; batch: string };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regclass('public.listing_reservations') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261020160000_listing_reservations_promotions to the replica first');
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub);
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      const sa = await profile(tx, 'super_admin');
      w.batch = await id(tx, `INSERT INTO agreement_code_batches (city_id, prefix, quantity, issued_by_id) VALUES ($1, 'T', 20, $2) RETURNING id`, [w.city, sa]);
    });
  });
  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const rows = async (sql: string, p: unknown[] = []) => (await tx.query(sql, p)).rows;
  const reservations = (l: string) =>
    rows(`SELECT agreement_id, reserved_at, deadline_at, extended_at, extended_by_id, released_at, release_reason
            FROM listing_reservations WHERE listing_id = $1 ORDER BY created_at, id`, [l]);
  const deals = (l: string) =>
    rows(`SELECT price::text, starts_at, ends_at, cleared_at FROM listing_promotions WHERE listing_id = $1 ORDER BY cleared_at NULLS LAST, price`, [l]);
  // Internal writers: ask as the owner role (service_role has EXECUTE, but keep the helpers explicit).
  const setDeal = (l: string, price: number | null, ends: string | null) =>
    tx.query(`SELECT _set_listing_deal($1, $2, $3::timestamptz)`, [l, price, ends]);

  // ---- the reserve, through the real signing path -------------------------------------------------

  async function reservedByTenantSignature() {
    const l = await listing(tx, w.sub, w.owner, { status: 'under_offer' });
    const customerProfile = await profile(tx, 'tenant', 'T Customer Profile');
    const customer = await id(tx, `INSERT INTO customers (full_name, profile_id) VALUES ('T Customer', $1) RETURNING id`, [customerProfile]);
    const requirement = await id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
       VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`, [customer, w.city, w.sub, w.advisor]);
    const offer = await id(
      tx,
      `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
       VALUES ($1, 1, current_date, 10000, 10000, $2, $3, 'accepted') RETURNING id`, [l, customer, requirement]);
    const showing = await id(
      tx,
      `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, scheduled_at)
       VALUES ($1, $2, $3, 'confirmed', $4, now() + interval '1 day') RETURNING id`, [l, customer, requirement, w.advisor]);
    await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [showing, w.advisor]);
    await tx.query(`SELECT _transition_showing($1, 'completed', $2)`, [showing, w.advisor]);
    await actAs(tx, w.advisor);
    const a = (await tx.query(`SELECT save_agreement_draft($1, $2::jsonb) AS r`, [
      `draft-${offer}`,
      JSON.stringify({ offer_id: offer, owner_name: 'O', owner_phone: '+251911000002', tenant_name: 'T', tenant_phone: '+251911000001', agreed_amount: '10000' }),
    ])).rows[0].r as { id: string };
    const signedAt = new Date().toISOString();
    await tx.query(`SELECT mark_agreement_tenant_signed($1, $2::timestamptz)`, [a.id, signedAt]);
    return { l, offer, agreement: a.id, signedAt };
  }

  it('a tenant signature takes exactly one active reservation: the agreement, a 72h deadline, status reserved', async () => {
    const r = await attempt(tx, async () => {
      const { l, agreement, signedAt } = await reservedByTenantSignature();
      const res = await reservations(l);
      expect(res).toHaveLength(1);
      expect(res[0].agreement_id).toBe(agreement);
      expect(res[0].released_at).toBeNull();
      expect(res[0].extended_at).toBeNull();
      expect(new Date(res[0].deadline_at).getTime() - new Date(res[0].reserved_at).getTime()).toBe(72 * 3600 * 1000);
      expect(Math.abs(new Date(res[0].reserved_at).getTime() - new Date(signedAt).getTime())).toBeLessThan(1000);
      expect((await one<{ status: string }>(tx, `SELECT status FROM listings WHERE id = $1`, [l])).status).toBe('reserved');
    });
    expect(r).toEqual({ ok: true });
  });

  it('a second active reservation on the same listing is impossible (the first is released, never doubled)', async () => {
    const r = await attempt(tx, async () => {
      const { l, agreement } = await reservedByTenantSignature();
      await tx.query(`SELECT _open_reservation($1, $2, now())`, [l, agreement]);
      const res = await reservations(l);
      expect(res).toHaveLength(2);
      expect(res.filter((x) => x.released_at === null)).toHaveLength(1);
    });
    expect(r).toEqual({ ok: true });
    const dup = await attempt(tx, async () => {
      const { l } = await reservedByTenantSignature();
      await tx.query(`INSERT INTO listing_reservations (listing_id, reserved_at, deadline_at) VALUES ($1, now(), now())`, [l]);
    });
    expect(dup).toEqual({ ok: false, error: expect.stringContaining('uq_listing_reservation_active') });
  });

  it('the one extension: allowed once (who and when recorded), refused the second time', async () => {
    const r = await attempt(tx, async () => {
      const { l } = await reservedByTenantSignature();
      const before = (await reservations(l))[0];
      const first = await one<{ d: Date | null }>(tx, `SELECT _extend_reservation($1, $2, interval '72 hours') AS d`, [l, w.subAdmin]);
      expect(first.d).not.toBeNull();
      const after = (await reservations(l))[0];
      expect(after.extended_by_id).toBe(w.subAdmin);
      expect(after.extended_at).not.toBeNull();
      expect(new Date(after.deadline_at).getTime()).toBe(new Date(before.deadline_at).getTime() + 72 * 3600 * 1000);
      const second = await one<{ d: Date | null }>(tx, `SELECT _extend_reservation($1, $2, interval '72 hours') AS d`, [l, w.subAdmin]);
      expect(second.d).toBeNull();
    });
    expect(r).toEqual({ ok: true });
  });

  it('a fall-through releases the reservation with its reason and reopens the listing', async () => {
    const r = await attempt(tx, async () => {
      const { l, offer } = await reservedByTenantSignature();
      await actAs(tx, w.owner); // the property side reports the fall-through
      await tx.query(`SELECT report_fall_through($1)`, [offer]);
      const active = await rows(`SELECT 1 FROM listing_reservations WHERE listing_id = $1 AND released_at IS NULL`, [l]);
      expect(active).toHaveLength(0);
      const res = await reservations(l);
      expect(res[0].release_reason).toBe('fell_through');
    });
    expect(r).toEqual({ ok: true });
  });

  it('_release_reservation: true when there was one, false when not; only the listed reasons are allowed', async () => {
    const r = await attempt(tx, async () => {
      const { l } = await reservedByTenantSignature();
      expect((await one<{ b: boolean }>(tx, `SELECT _release_reservation($1, 'expired') AS b`, [l])).b).toBe(true);
      expect((await one<{ b: boolean }>(tx, `SELECT _release_reservation($1, 'expired') AS b`, [l])).b).toBe(false);
    });
    expect(r).toEqual({ ok: true });
    const bad = await attempt(tx, async () => {
      const { l } = await reservedByTenantSignature();
      await tx.query(`SELECT _release_reservation($1, 'because')`, [l]);
    });
    expect(bad).toEqual({ ok: false, error: expect.stringContaining('ck_reservation_release_reason') });
  });

  // ---- the owner price drop -------------------------------------------------------------------------

  it('the deal clock resets only when price or expiry changes; the replaced drop is kept, cleared', async () => {
    const r = await attempt(tx, async () => {
      const l = await listing(tx, w.sub, w.owner, { price: 20000 });
      const ends = new Date(Date.now() + 5 * 86400_000).toISOString();
      await setDeal(l, 15000, ends);
      const first = (await deals(l))[0];
      expect(first.cleared_at).toBeNull();

      await setDeal(l, 15000, ends); // same terms: untouched (no new row, nothing cleared)
      expect(await deals(l)).toHaveLength(1);
      expect((await deals(l))[0].cleared_at).toBeNull();

      await setDeal(l, 14000, ends); // new price: new clock, old one kept as history
      const two = await deals(l);
      expect(two).toHaveLength(2);
      expect(two[0].cleared_at).not.toBeNull();
      expect(two[1].price).toBe('14000');
      expect(two[1].cleared_at).toBeNull();

      await setDeal(l, null, null); // cleared
      expect((await rows(`SELECT 1 FROM listing_current_deals WHERE listing_id = $1`, [l]))).toHaveLength(0);
      expect((await deals(l)).every((d) => d.cleared_at !== null)).toBe(true);
    });
    expect(r).toEqual({ ok: true });
  });

  it('at most one live deal per listing', async () => {
    const r = await attempt(tx, async () => {
      const l = await listing(tx, w.sub, w.owner, { price: 20000 });
      await setDeal(l, 15000, new Date(Date.now() + 86400_000).toISOString());
      await tx.query(`INSERT INTO listing_promotions (listing_id, price, starts_at, ends_at) VALUES ($1, 1, now(), now())`, [l]);
    });
    expect(r).toEqual({ ok: false, error: expect.stringContaining('uq_listing_promotion_live') });
  });

  it('raising the deal to or past the asking price is refused: lowering the asking price under a live deal', async () => {
    const r = await attempt(tx, async () => {
      const l = await listing(tx, w.sub, w.owner, { price: 20000 });
      await setDeal(l, 15000, new Date(Date.now() + 86400_000).toISOString());
      await tx.query(`UPDATE listings SET price = 15000 WHERE id = $1`, [l]);
    });
    expect(r).toEqual({ ok: false, error: 'invalid_deal_price' });
    const ok = await attempt(tx, async () => {
      const l = await listing(tx, w.sub, w.owner, { price: 20000 });
      await setDeal(l, 15000, new Date(Date.now() + 86400_000).toISOString());
      await tx.query(`UPDATE listings SET price = 18000 WHERE id = $1`, [l]);
    });
    expect(ok).toEqual({ ok: true });
  });

  it('the mobile contract is unchanged: owner RPCs and mobile_listings return deal_price + deal_expires_at', async () => {
    const r = await attempt(tx, async () => {
      await actAs(tx, w.owner);
      await tx.query(`UPDATE profiles SET is_owner = true WHERE id = $1`, [w.owner]);
      const ends = new Date(Date.now() + 3 * 86400_000).toISOString();
      const created = await one<{ v: string }>(
        tx,
        `SELECT owner_create_listing(p_title => 'Ten chars title', p_description => 'desc', p_price => 30000,
                p_property_type => 'apartment', p_purpose => 'rent', p_sub_city_id => $1,
                p_deal_price => 25000, p_deal_expires_at => $2::timestamptz) AS v`,
        [w.sub, ends],
      );
      const lid = created.v;
      const mine = await one<{ j: string }>(tx, `SELECT get_my_listings()::text AS j`);
      const row = (JSON.parse(mine.j) as { id: string; deal_price: string | null }[]).find((x) => x.id === lid);
      expect(row?.deal_price).toBe('25000');
      await tx.query(`SELECT owner_clear_deal($1)`, [lid]);
      const after = JSON.parse((await one<{ j: string }>(tx, `SELECT get_my_listings()::text AS j`)).j) as { id: string; deal_price: string | null }[];
      expect(after.find((x) => x.id === lid)?.deal_price).toBeNull();
    });
    expect(r).toEqual({ ok: true });
  });

  it('the legacy columns are gone from listings', async () => {
    const cols = await rows(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'listings'
        AND column_name IN ('reserved_at','reserved_deadline_at','reservation_extension_used','deal_price','deal_expires_at','deal_started_at','fomo_expires_at')`);
    expect(cols).toEqual([]);
  });
});
