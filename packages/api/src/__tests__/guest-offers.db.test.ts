/**
 * Oct-19 plan P3.3 — offers for phone-only customers
 * (migrations 20261022100000_guest_offer_action_types, 20261022110000_guest_offers).
 *
 *   authority   advisor (own requirement), intake agent and City Admin (own city) and super_admin
 *               may trigger the OTP; a broker, a SubCity Admin, an advisor who does not own the
 *               requirement and a foreign-city intake agent are refused
 *   OTP         a wrong code is a RESULT and counts attempts (5 max); the right one verifies the
 *               phone; a stale code is refused
 *   unverified  drafting without a fresh verified OTP -> customer_phone_unverified
 *   confirm     draft -> token -> confirm moves the offer to `submitted` with the three
 *               on_behalf_actions rows; a token is single-use, expires, and every bad token reads
 *               the same (guest_token_invalid)
 *   contact     get_offer_contact is unchanged: still refuses (not_accepted) on a submitted offer
 * Every write is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7, actAs, attempt, closeRolledBackTx, hasDatabase, id, keep, listing, one, openRolledBackTx, profile, staff, type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('P3.3 guest offers (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string; otherCity: string; owner: string; advisor: string; otherAdvisor: string;
    subAdmin: string; cityAdmin: string; intake: string; foreignIntake: string; broker: string; superAdmin: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public.draft_offer_for_guest') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261022110000_guest_offers to the replica first');
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.otherCity = await id(tx, `INSERT INTO cities (name) VALUES ('T Other ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub);
      w.otherAdvisor = await staff.advisor(tx, w.sub);
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.cityAdmin = await staff.cityAdmin(tx, w.city);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.superAdmin = await profile(tx, 'super_admin');
      w.intake = await profile(tx, 'intake_agent', 'T Intake');
      w.foreignIntake = await profile(tx, 'intake_agent', 'T Foreign Intake');
      await tx.query(`INSERT INTO intake_city_assignments (profile_id, city_id) VALUES ($1, $2), ($3, $4)`, [w.intake, w.city, w.foreignIntake, w.otherCity]);
    });
  });
  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  /** A live requirement for a customer with a phone and NO profile. */
  async function guest(opts: { withProfile?: boolean } = {}) {
    const profileId = opts.withProfile ? await profile(tx, 'tenant', 'T Registered') : null;
    const customer = await id(tx, `INSERT INTO customers (full_name, profile_id) VALUES ('T Guest', $1) RETURNING id`, [profileId]);
    const contact = await id(
      tx,
      `INSERT INTO customer_contacts (customer_id, kind, value, is_primary) VALUES ($1, 'phone', $2, true) RETURNING id`,
      [customer, `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`],
    );
    const requirement = await id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
       VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`,
      [customer, w.city, w.sub, w.advisor],
    );
    const l = await listing(tx, w.sub, w.owner, { status: 'active' });
    await tx.query(`UPDATE listings SET is_public = true WHERE id = $1`, [l]);
    return { customer, contact, requirement, listing: l };
  }

  /** What the TypeScript action does with service_role: store the code. */
  async function issue(requirement: string, actor: string, code = '123456') {
    await actAs(tx, null);
    return one<{ r: { phone: string } }>(tx, `SELECT _store_customer_phone_otp($1, $2, $3) AS r`, [requirement, actor, code]);
  }
  const verify = async (who: string, requirement: string, code: string) => {
    await actAs(tx, who);
    return (await one<{ r: Record<string, unknown> }>(tx, `SELECT verify_customer_phone_otp($1, $2) AS r`, [requirement, code])).r;
  };
  const draft = async (who: string, g: { requirement: string; listing: string }, amount = 9000) => {
    await actAs(tx, who);
    return (await one<{ r: { offer_id: string; call_record_id: string } }>(
      tx,
      `SELECT draft_offer_for_guest($1, $2, $3, 1, current_date + 7, 'Customer agreed on the call at 10:00') AS r`,
      [g.requirement, g.listing, amount],
    )).r;
  };
  const status = async (offer: string) => (await one<{ s: string }>(tx, `SELECT status::text AS s FROM offers WHERE id = $1`, [offer])).s;

  it('only the advisor of the requirement, an intake agent / City Admin of its city and super_admin may act', async () => {
    const r = await attempt(tx, async () => {
      const g = await guest();
      for (const who of [w.advisor, w.intake, w.cityAdmin, w.superAdmin]) {
        expect(await attempt(tx, () => issue(g.requirement, who)), who).toEqual({ ok: true });
      }
      for (const [name, who] of Object.entries({ broker: w.broker, subAdmin: w.subAdmin, otherAdvisor: w.otherAdvisor, foreignIntake: w.foreignIntake })) {
        expect(await attempt(tx, () => issue(g.requirement, who)), name).toEqual({ ok: false, error: 'forbidden' });
        expect(await attempt(tx, () => verify(who, g.requirement, '123456')), `verify ${name}`).toEqual({ ok: false, error: 'forbidden' });
        expect(await attempt(tx, () => draft(who, g)), `draft ${name}`).toEqual({ ok: false, error: 'forbidden' });
      }
    });
    expect(r).toEqual({ ok: true });
  });

  it('refuses the OTP flow for a customer who has an app account, or no phone', async () => {
    const r = await attempt(tx, async () => {
      const registered = await guest({ withProfile: true });
      expect(await attempt(tx, () => issue(registered.requirement, w.advisor))).toEqual({ ok: false, error: 'customer_registered' });
      const g = await guest();
      await tx.query(`DELETE FROM customer_contacts WHERE id = $1`, [g.contact]);
      expect(await attempt(tx, () => issue(g.requirement, w.advisor))).toEqual({ ok: false, error: 'customer_has_no_phone' });
    });
    expect(r).toEqual({ ok: true });
  });

  it('unverified phone: drafting is refused until the code is read back; a stale verification is refused too', async () => {
    const r = await attempt(tx, async () => {
      const g = await guest();
      expect(await attempt(tx, () => draft(w.advisor, g))).toEqual({ ok: false, error: 'customer_phone_unverified' });

      await issue(g.requirement, w.advisor, '654321');
      expect(await attempt(tx, () => draft(w.advisor, g)), 'issued but not read back').toEqual({ ok: false, error: 'customer_phone_unverified' });

      expect(await verify(w.advisor, g.requirement, '654321')).toEqual({ verified: true });
      const d = await draft(w.advisor, g);
      expect(await status(d.offer_id)).toBe('draft');

      await actAs(tx, null);
      await tx.query(`UPDATE customer_phone_otps SET consumed_at = now() - interval '2 hours' WHERE requirement_id = $1`, [g.requirement]);
      const g2 = { ...g };
      await tx.query(`DELETE FROM offers WHERE id = $1`, [d.offer_id]);
      expect(await attempt(tx, () => draft(w.advisor, g2)), 'consent older than 30 minutes').toEqual({ ok: false, error: 'customer_phone_unverified' });
    });
    expect(r).toEqual({ ok: true });
  });

  it('a wrong code is a result that counts attempts; the fifth miss locks the code; an expired one is refused', async () => {
    const r = await attempt(tx, async () => {
      const g = await guest();
      expect((await verify(w.advisor, g.requirement, '000000')).reason, 'nothing requested').toBe('otp_not_requested');

      await issue(g.requirement, w.advisor, '111111');
      expect(await verify(w.advisor, g.requirement, '999999')).toEqual({ verified: false, reason: 'otp_invalid', attempts_left: 4 });
      expect(await verify(w.advisor, g.requirement, '999998')).toMatchObject({ reason: 'otp_invalid', attempts_left: 3 });
      for (let i = 0; i < 3; i++) await verify(w.advisor, g.requirement, '000001');
      expect((await verify(w.advisor, g.requirement, '111111')).reason, 'right code after 5 misses').toBe('otp_attempts_exceeded');

      await issue(g.requirement, w.advisor, '222222');
      await actAs(tx, null);
      await tx.query(`UPDATE customer_phone_otps SET expires_at = now() - interval '1 minute' WHERE requirement_id = $1 AND consumed_at IS NULL`, [g.requirement]);
      expect((await verify(w.advisor, g.requirement, '222222')).reason).toBe('otp_expired');
    });
    expect(r).toEqual({ ok: true });
  });

  it('draft -> link -> confirm: the offer is submitted, all three actions are logged, the token is single-use', async () => {
    const r = await attempt(tx, async () => {
      const g = await guest();
      await issue(g.requirement, w.intake, '424242');
      expect(await verify(w.intake, g.requirement, '424242')).toEqual({ verified: true });
      const d = await draft(w.intake, g);

      const token = 'a'.repeat(43);
      await actAs(tx, null);
      const issued = await one<{ r: { amount: string | number } }>(tx, `SELECT _issue_offer_guest_token($1, $2, $3) AS r`, [d.offer_id, w.intake, token]);
      expect(Number(issued.r.amount)).toBe(9000);
      expect((await one<{ r: { offer_id: string; amount: number } }>(tx, `SELECT get_guest_offer_for_token($1) AS r`, [token])).r).toMatchObject({ offer_id: d.offer_id, amount: 9000 });

      // A broker cannot mint a link for the draft.
      expect(await attempt(tx, () => one(tx, `SELECT _issue_offer_guest_token($1, $2, $3) AS r`, [d.offer_id, w.broker, 'b'.repeat(43)]))).toEqual({ ok: false, error: 'forbidden' });

      const done = await one<{ r: { state: string } }>(tx, `SELECT confirm_guest_offer($1) AS r`, [token]);
      expect(done.r.state).toBe('submitted');
      expect(await status(d.offer_id)).toBe('submitted');

      const actions = await tx.query(`SELECT action_type::text AS t, agent_id FROM on_behalf_actions WHERE offer_id = $1 OR (action_type = 'guest_phone_verify' AND agent_id = $2) ORDER BY created_at, id`, [d.offer_id, w.intake]);
      expect(actions.rows.map((a) => a.t)).toEqual(expect.arrayContaining(['guest_phone_verify', 'guest_offer_draft', 'guest_offer_confirm']));
      const ev = await one<{ actor_type: string; on_behalf_agent_id: string }>(tx, `SELECT actor_type::text, on_behalf_agent_id FROM offer_events WHERE offer_id = $1`, [d.offer_id]);
      expect(ev).toEqual({ actor_type: 'on_behalf', on_behalf_agent_id: w.intake });

      // Single use, and every kind of bad token reads the same.
      for (const t of [token, 'z'.repeat(43), '']) {
        expect(await attempt(tx, () => one(tx, `SELECT confirm_guest_offer($1) AS r`, [t])), `confirm ${t.slice(0, 3)}`).toEqual({ ok: false, error: 'guest_token_invalid' });
        expect(await attempt(tx, () => one(tx, `SELECT get_guest_offer_for_token($1) AS r`, [t]))).toEqual({ ok: false, error: 'guest_token_invalid' });
      }
    });
    expect(r).toEqual({ ok: true });
  });

  it('an expired link and a link for a draft that is no longer a draft are guest_token_invalid; a new link replaces the old', async () => {
    const r = await attempt(tx, async () => {
      const g = await guest();
      await issue(g.requirement, w.advisor, '515151');
      await verify(w.advisor, g.requirement, '515151');
      const d = await draft(w.advisor, g);
      await actAs(tx, null);
      const first = 'c'.repeat(43), second = 'd'.repeat(43);
      await tx.query(`SELECT _issue_offer_guest_token($1, $2, $3)`, [d.offer_id, w.advisor, first]);
      await tx.query(`SELECT _issue_offer_guest_token($1, $2, $3)`, [d.offer_id, w.advisor, second]);
      expect(await attempt(tx, () => one(tx, `SELECT get_guest_offer_for_token($1) AS r`, [first]))).toEqual({ ok: false, error: 'guest_token_invalid' });

      await tx.query(`UPDATE offer_guest_tokens SET expires_at = now() - interval '1 minute' WHERE offer_id = $1 AND used_at IS NULL`, [d.offer_id]);
      expect(await attempt(tx, () => one(tx, `SELECT confirm_guest_offer($1) AS r`, [second]))).toEqual({ ok: false, error: 'guest_token_invalid' });
    });
    expect(r).toEqual({ ok: true });
  });

  it('P5.3: cancelling a draft voids its link, withdraws the offer, is logged, and is refused for outsiders', async () => {
    const r = await attempt(tx, async () => {
      const g = await guest();
      await issue(g.requirement, w.advisor, '616161');
      await verify(w.advisor, g.requirement, '616161');
      const d = await draft(w.advisor, g);
      await actAs(tx, null);
      const token = 'f'.repeat(43);
      await tx.query(`SELECT _issue_offer_guest_token($1, $2, $3)`, [d.offer_id, w.advisor, token]);

      await actAs(tx, w.broker);
      expect(await attempt(tx, () => one(tx, `SELECT cancel_guest_offer_draft($1) AS r`, [d.offer_id]))).toEqual({ ok: false, error: 'forbidden' });

      await actAs(tx, w.advisor);
      expect((await one<{ r: { state: string } }>(tx, `SELECT cancel_guest_offer_draft($1) AS r`, [d.offer_id])).r.state).toBe('withdrawn');
      await actAs(tx, null);
      const o = await one<{ status: string; close_reason: string }>(tx, `SELECT status::text, close_reason::text FROM offers WHERE id = $1`, [d.offer_id]);
      expect(o).toMatchObject({ status: 'withdrawn', close_reason: 'customer_withdrew' });
      expect(await attempt(tx, () => one(tx, `SELECT get_guest_offer_for_token($1) AS r`, [token]))).toEqual({ ok: false, error: 'guest_token_invalid' });
      expect(await attempt(tx, () => one(tx, `SELECT confirm_guest_offer($1) AS r`, [token]))).toEqual({ ok: false, error: 'guest_token_invalid' });
      const logged = await tx.query(`SELECT 1 FROM on_behalf_actions WHERE offer_id = $1 AND action_type = 'guest_offer_cancel'`, [d.offer_id]);
      expect(logged.rowCount).toBe(1);

      await actAs(tx, w.advisor);
      expect(await attempt(tx, () => one(tx, `SELECT cancel_guest_offer_draft($1) AS r`, [d.offer_id]))).toEqual({ ok: false, error: 'offer_draft_not_found' });
    });
    expect(r).toEqual({ ok: true });
  });

  it('contact exchange is unchanged: a confirmed guest offer is still gated by get_offer_contact (not accepted)', async () => {
    const r = await attempt(tx, async () => {
      const g = await guest();
      await issue(g.requirement, w.advisor, '616161');
      await verify(w.advisor, g.requirement, '616161');
      const d = await draft(w.advisor, g);
      await actAs(tx, null);
      await tx.query(`SELECT _issue_offer_guest_token($1, $2, $3)`, [d.offer_id, w.advisor, 'e'.repeat(43)]);
      await tx.query(`SELECT confirm_guest_offer($1)`, ['e'.repeat(43)]);
      const responder = (await one<{ r: string }>(tx, `SELECT coalesce(local_broker_id, owner_id) AS r FROM listings WHERE id = $1`, [g.listing])).r;
      await actAs(tx, responder);
      expect(await attempt(tx, () => one(tx, `SELECT get_offer_contact($1) AS r`, [d.offer_id]))).toEqual({ ok: false, error: 'not_accepted' });
      // The guest has no profile, so nobody on the customer side can read the owner's contact either.
      await actAs(tx, w.broker);
      expect(await attempt(tx, () => one(tx, `SELECT get_offer_contact($1) AS r`, [d.offer_id]))).toEqual({ ok: false, error: 'forbidden' });
    });
    expect(r).toEqual({ ok: true });
  });

  it('the registered-customer flow keeps its rule: draft_offer still raises customer_not_registered for a guest', async () => {
    const r = await attempt(tx, async () => {
      const g = await guest();
      await actAs(tx, w.advisor);
      expect(
        await attempt(tx, () => tx.query(`SELECT draft_offer($1, $2, 9000, 1, current_date + 7) AS r`, [g.requirement, g.listing])),
      ).toEqual({ ok: false, error: 'customer_not_registered' });
    });
    expect(r).toEqual({ ok: true });
  });
});
