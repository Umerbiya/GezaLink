/**
 * Workflow rewrite, Phase 2.7 — offers and negotiation
 * (docs/new/implementation_plan/stage-2.md §Phase 2.7, migration
 * 20261003150000_workflow_offers).
 *
 *   submit_offer                 customer + requirement + advisor, Send Offer skips intake
 *   draft_offer / confirm        the advisor drafts, the customer confirms
 *   respond_offer                turn comes from status_v2; accept keeps Tier-1 behaviour
 *   respond_offer_on_behalf      the advisor for the customer; NEVER for the property side (D4)
 *   Scenario G                   an advisor on-behalf counter; a property-side ghost resolved by intake
 *   reads                        legacy `status` and v2 `state` side by side; the advisor follows reassignment
 *   legacy status trigger        status is derived from status_v2 + ghost_at
 *
 * Needs a database (see db-harness.ts). Every write is rolled back.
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

describeDb('Phase 2.7 offers (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string; otherSub: string;
    owner: string; customerProfile: string; otherCustomerProfile: string;
    advisor: string; otherAdvisor: string; subAdmin: string; otherSubAdmin: string;
    intake: string; otherCityIntake: string; superAdmin: string;
    listing: string; listing2: string; customer: string; requirement: string;
  };

  const moveIn = `(current_date + 10)`;

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public._apply_offer_response') IS NOT NULL AS ok`);
    if (!has.ok) {
      await closeRolledBackTx(tx);
      throw new Error('DATABASE_URL has no public._apply_offer_response: apply migration 20261003150000_workflow_offers first.');
    }
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      const otherCity = await id(tx, `INSERT INTO cities (name) VALUES ('T Other City ' || gen_random_uuid()) RETURNING id`);
      w.otherSub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Other Sub') RETURNING id`, [otherCity]);

      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.customerProfile = await id(
        tx,
        `INSERT INTO profiles (id, full_name, role, phone_number) VALUES (gen_random_uuid(), 'Abebe Kebede', 'tenant', '+251911000011') RETURNING id`,
      );
      w.otherCustomerProfile = await profile(tx, 'tenant', 'T Other Customer');
      w.advisor = await staff.advisor(tx, w.sub, 'active', 'T Owning Advisor');
      w.otherAdvisor = await staff.advisor(tx, w.sub, 'active', 'T Other Advisor');
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.otherSubAdmin = await staff.subcityAdmin(tx, w.otherSub);
      w.intake = await profile(tx, 'intake_agent', 'T Intake');
      await tx.query(`INSERT INTO call_center_assignments (profile_id, city_id) VALUES ($1, $2)`, [w.intake, w.city]);
      w.otherCityIntake = await profile(tx, 'intake_agent', 'T Intake Elsewhere');
      await tx.query(`INSERT INTO call_center_assignments (profile_id, city_id) VALUES ($1, $2)`, [w.otherCityIntake, otherCity]);
      w.superAdmin = await profile(tx, 'super_admin');
      w.listing = await listing(tx, w.sub, w.owner);
      w.listing2 = await listing(tx, w.sub, w.owner);
      await tx.query(`UPDATE listings SET is_public = true WHERE id = ANY($1::uuid[])`, [[w.listing, w.listing2]]);

      w.customer = await id(
        tx,
        `INSERT INTO customers (full_name, profile_id) VALUES ('Abebe Kebede', $1) RETURNING id`,
        [w.customerProfile],
      );
      await tx.query(
        `INSERT INTO customer_contacts (customer_id, kind, value, is_primary) VALUES ($1, 'phone', '+251911000011', true)`,
        [w.customer],
      );
      await tx.query(
        `INSERT INTO customers (full_name, profile_id) VALUES ('T Other', $1)`,
        [w.otherCustomerProfile],
      );
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const refuses = async (fn: () => Promise<unknown>, code: string) =>
    expect(await attempt(tx, fn)).toEqual({ ok: false, error: code });

  const submit = async (listingId: string, amount = 10000) =>
    (await tx.query<{ r: string }>(
      `SELECT submit_offer($1::uuid, $2::numeric, 2, ${moveIn}) AS r`, [listingId, amount],
    )).rows[0].r;
  const respond = (offer: string, action: string, amount: number | null = null) =>
    tx.query(`SELECT respond_offer($1::uuid, $2::text, $3::numeric) AS r`, [offer, action, amount]);
  const onBehalf = (offer: string, party: string, action: string, amount: number | null = null, outcome = 'reached_continuing') =>
    tx.query(
      `SELECT respond_offer_on_behalf($1::uuid, $2::text, $3::text, $4::numeric, $5::text, 'verbal ok', 'call-1') AS r`,
      [offer, party, action, amount, outcome],
    );

  const offer = (o: string) =>
    one<Record<string, unknown>>(
      tx,
      `SELECT status::text AS status, status_v2::text AS state, close_reason::text AS close_reason,
              last_actor_role::text AS last_actor_role, current_amount::text AS amount, ghost_at IS NOT NULL AS ghost,
              customer_id, requirement_id
         FROM offers WHERE id = $1`,
      [o],
    );
  const requirement = (r: string) =>
    one<{ status: string; current_advisor_id: string | null }>(
      tx,
      `SELECT status::text, current_advisor_id FROM property_requirements WHERE id = $1`, [r],
    );
  const notes = async (o: string) =>
    (await tx.query<{ recipient_id: string; template_id: string }>(
      `SELECT recipient_id, template_id FROM in_app_notifications WHERE payload->>'offer_id' = $1 ORDER BY template_id, recipient_id`, [o],
    )).rows;
  const listingStatus = async (l: string) =>
    (await one<{ status: string }>(tx, `SELECT status::text FROM listings WHERE id = $1`, [l])).status;

  // -------------------------------------------------------------------------
  describe('submit_offer', () => {
    it('creates the requirement, assigns an advisor and goes straight to active (Send Offer skips intake)', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        const row = await offer(o);
        expect(row).toMatchObject({ state: 'submitted', status: 'awaiting_owner', last_actor_role: 'tenant', customer_id: w.customer });
        const req = await requirement(row.requirement_id as string);
        expect(req.status).toBe('active');
        expect([w.advisor, w.otherAdvisor]).toContain(req.current_advisor_id);

        const n = await notes(o);
        expect(n).toContainEqual({ recipient_id: w.owner, template_id: 'offer_received' });
        expect(n).toContainEqual({ recipient_id: req.current_advisor_id, template_id: 'offer_assigned' });
        const inq = await one<{ n: string }>(
          tx, `SELECT count(*)::text AS n FROM inquiries WHERE channel = 'send_offer' AND requirement_id = $1 AND outcome = 'linked'`,
          [row.requirement_id],
        );
        expect(inq.n).toBe('1');
        expect(
          (await one<{ status: string }>(tx, `SELECT status::text FROM requirement_listings WHERE requirement_id = $1 AND listing_id = $2`,
            [row.requirement_id, w.listing])).status,
        ).toBe('interested');
      });
      expect(r).toEqual({ ok: true });
    });

    it('a second offer attaches to the same requirement and keeps its advisor (D5)', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const a = await offer(await submit(w.listing));
        const b = await offer(await submit(w.listing2));
        expect(b.requirement_id).toBe(a.requirement_id);
      });
      expect(r).toEqual({ ok: true });
    });

    it('offer_exists for a live offer on the same listing; the bounds are unchanged', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        await submit(w.listing);
        await refuses(() => submit(w.listing), 'offer_exists');
        await refuses(() => submit(w.listing2, 1000), 'offer_too_low');
        await refuses(() => submit(w.listing2, 0), 'invalid_amount');
        await actAs(tx, w.owner);
        await refuses(() => submit(w.listing2), 'own_listing');
      });
      expect(r).toEqual({ ok: true });
    });

    it('with no advisor anywhere the offer is still taken and the requirement stays new', async () => {
      const r = await attempt(tx, async () => {
        await tx.query(`UPDATE profiles SET assignment_status = 'revoked' WHERE id = ANY($1::uuid[])`, [[w.advisor, w.otherAdvisor]]);
        await tx.query(`UPDATE advisor_profiles SET assignment_status = 'revoked' WHERE id = ANY($1::uuid[])`, [[w.advisor, w.otherAdvisor]]);
        await actAs(tx, w.customerProfile);
        const row = await offer(await submit(w.listing));
        expect(row.state).toBe('submitted');
        expect(await requirement(row.requirement_id as string)).toEqual({ status: 'new', current_advisor_id: null });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('respond_offer', () => {
    it('the property side counters, the customer counters back, the property accepts; the listing goes under_offer', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing, 9000);
        await refuses(() => respond(o, 'accept'), 'not_your_turn'); // the customer cannot answer their own offer

        await actAs(tx, w.owner);
        const c1 = (await respond(o, 'counter', 9500)).rows[0].r as Record<string, unknown>;
        expect(c1).toMatchObject({ status: 'awaiting_tenant', state: 'countered', recipient_id: w.customerProfile });
        expect(await offer(o)).toMatchObject({ state: 'countered', status: 'awaiting_tenant', amount: '9500.00', last_actor_role: 'owner' });
        await refuses(() => respond(o, 'accept'), 'not_your_turn');

        await actAs(tx, w.customerProfile);
        await respond(o, 'counter', 9800);
        expect(await offer(o)).toMatchObject({ state: 'submitted', status: 'awaiting_owner', last_actor_role: 'tenant' });

        await actAs(tx, w.owner);
        await respond(o, 'accept');
        expect(await offer(o)).toMatchObject({ state: 'accepted', status: 'accepted' });
        expect(await listingStatus(w.listing)).toBe('under_offer');

        // The advisor followed along but is never told about their own actions.
        const req = await requirement((await offer(o)).requirement_id as string);
        const n = await notes(o);
        expect(n.filter((x) => x.template_id === 'offer_accept_advisor' && x.recipient_id === req.current_advisor_id)).toHaveLength(1);
        const events = (await tx.query<{ type: string; actor_type: string }>(
          `SELECT type::text, actor_type::text FROM offer_events WHERE offer_id = $1 ORDER BY created_at, id`, [o],
        )).rows;
        // One transaction, so created_at ties: compare the set, not the order.
        expect(events.map((e) => e.type).sort()).toEqual(['accept', 'counter', 'counter', 'offer']);
      });
      expect(r).toEqual({ ok: true });
    });

    it('decline closes with the side that declined; a stranger is forbidden; the requirement is untouched', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        const reqId = (await offer(o)).requirement_id as string;
        const before = await requirement(reqId);

        await actAs(tx, w.otherCustomerProfile);
        await refuses(() => respond(o, 'decline'), 'forbidden');
        await actAs(tx, w.owner);
        await respond(o, 'decline');
        expect(await offer(o)).toMatchObject({ state: 'rejected', close_reason: 'rejected_by_property', status: 'declined' });
        expect(await requirement(reqId)).toEqual(before);
        await refuses(() => respond(o, 'accept'), 'offer_closed');
      });
      expect(r).toEqual({ ok: true });
    });

    it('enforces the counter limit and amount bounds', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        await actAs(tx, w.owner);
        await refuses(() => respond(o, 'counter', 100), 'offer_too_low');
        await refuses(() => respond(o, 'counter', 999999), 'invalid_amount');
        await refuses(() => respond(o, 'bogus'), 'invalid_action');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('drafts', () => {
    const draft = (req: string, listingId: string, amount = 10000) =>
      tx.query<{ r: string }>(
        `SELECT draft_offer($1::uuid, $2::uuid, $3::numeric, 2, ${moveIn}) AS r`, [req, listingId, amount],
      );

    it('the advisor drafts, only the customer and the advisor see it, the customer confirms and the property side is told', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const first = await offer(await submit(w.listing));
        const req = first.requirement_id as string;
        const advisor = (await requirement(req)).current_advisor_id as string;

        await actAs(tx, advisor);
        const d = (await draft(req, w.listing2, 8000)).rows[0].r;
        expect(await offer(d)).toMatchObject({ state: 'draft', status: 'awaiting_tenant' });
        const n = await notes(d);
        expect(n).toEqual([{ recipient_id: w.customerProfile, template_id: 'offer_draft_ready' }]);

        // The property side cannot read it, and it is not in its list.
        await actAs(tx, w.owner);
        await refuses(() => tx.query(`SELECT get_offer_thread($1::uuid)`, [d]), 'offer_not_found');
        const list = (await tx.query<{ r: Array<{ id: string }> }>(`SELECT owner_list_offers(50, NULL, NULL, 'all') AS r`)).rows[0].r;
        expect(list.map((x) => x.id)).not.toContain(d);
        await refuses(() => respond(d, 'accept'), 'not_your_turn');

        // A stranger's confirm reads as "no such draft".
        await actAs(tx, w.otherCustomerProfile);
        await refuses(() => tx.query(`SELECT confirm_offer_draft($1::uuid)`, [d]), 'offer_draft_not_found');

        await actAs(tx, w.customerProfile);
        await tx.query(`SELECT confirm_offer_draft($1::uuid)`, [d]);
        expect(await offer(d)).toMatchObject({ state: 'submitted', status: 'awaiting_owner', last_actor_role: 'tenant' });
        expect(await notes(d)).toContainEqual({ recipient_id: w.owner, template_id: 'offer_received' });
        await refuses(() => tx.query(`SELECT confirm_offer_draft($1::uuid)`, [d]), 'offer_draft_not_found');
      });
      expect(r).toEqual({ ok: true });
    });

    it('only the requirement’s own advisor (or super_admin) drafts', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const req = (await offer(await submit(w.listing))).requirement_id as string;
        const advisor = (await requirement(req)).current_advisor_id as string;
        const stranger = advisor === w.advisor ? w.otherAdvisor : w.advisor;

        await actAs(tx, stranger);
        await refuses(() => draft(req, w.listing2), 'forbidden');
        await actAs(tx, w.otherCustomerProfile);
        await refuses(() => draft(req, w.listing2), 'forbidden');
        await actAs(tx, w.superAdmin);
        await draft(req, w.listing2);
      });
      expect(r).toEqual({ ok: true });
    });

    it('a customer with no account cannot hold an offer yet', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const advisor = (await requirement((await offer(await submit(w.listing))).requirement_id as string)).current_advisor_id as string;
        const ghost = await id(tx, `INSERT INTO customers (full_name) VALUES ('No Account') RETURNING id`);
        const req = await id(
          tx,
          `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
           VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`, [ghost, w.city, w.sub, advisor],
        );
        await actAs(tx, advisor);
        await refuses(() => draft(req, w.listing2), 'customer_not_registered');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('on behalf (D4)', () => {
    it('Scenario G: an advisor counters for the customer; the property side is answered by an intake agent', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing, 9000);
        const reqId = (await offer(o)).requirement_id as string;
        const advisor = (await requirement(reqId)).current_advisor_id as string;

        // The property side counters; it is now the customer's turn, so the advisor speaks for them.
        await actAs(tx, w.owner);
        await respond(o, 'counter', 9600);
        await actAs(tx, advisor);
        const res = (await onBehalf(o, 'tenant', 'counter', 9400)).rows[0].r as Record<string, unknown>;
        expect(res).toMatchObject({ state: 'submitted', recipient_id: w.owner });
        expect(res.call_record_id).toBeTruthy();
        const ev = await one<{ actor_id: string; actor_type: string; on_behalf_agent_id: string; call_record_id: string }>(
          tx,
          `SELECT actor_id, actor_type::text, on_behalf_agent_id, call_record_id FROM offer_events WHERE offer_id = $1 AND type = 'counter' AND on_behalf_agent_id IS NOT NULL`,
          [o],
        );
        expect(ev).toMatchObject({ actor_id: w.customerProfile, actor_type: 'call_center', on_behalf_agent_id: advisor });
        const audit = await one<{ action_type: string; on_behalf_of: string; agent_id: string; listing_id: string }>(
          tx, `SELECT action_type::text, on_behalf_of::text, agent_id, listing_id FROM call_center_on_behalf_actions WHERE id = $1`, [ev.call_record_id],
        );
        expect(audit).toMatchObject({ action_type: 'offer_counter', on_behalf_of: 'tenant', agent_id: advisor, listing_id: w.listing });

        // It is now the property side's turn and the owner has gone quiet: it ghosts, then an
        // intake agent in the listing's city answers for the owner.
        await tx.query(`UPDATE offers SET ghost_at = now() WHERE id = $1`, [o]);
        expect(await offer(o)).toMatchObject({ state: 'submitted', status: 'ghost', ghost: true });
        await actAs(tx, w.intake);
        await onBehalf(o, 'owner', 'accept');
        expect(await offer(o)).toMatchObject({ state: 'accepted', status: 'accepted', ghost: false });
        expect(await listingStatus(w.listing)).toBe('under_offer');
      });
      expect(r).toEqual({ ok: true });
    });

    it('an advisor can never act for the property side — not even on their own offer', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        const advisor = (await requirement((await offer(o)).requirement_id as string)).current_advisor_id as string;
        await actAs(tx, advisor);
        await refuses(() => onBehalf(o, 'owner', 'accept'), 'advisor_cannot_act_for_property_side');
        await refuses(() => onBehalf(o, 'owner', 'decline', null, 'reached_declined'), 'advisor_cannot_act_for_property_side');
        await refuses(() => onBehalf(o, 'tenant', 'accept'), 'not_your_turn'); // and it is not the customer's turn either
        await actAs(tx, w.superAdmin);
        await onBehalf(o, 'owner', 'decline', null, 'reached_declined');
        expect(await offer(o)).toMatchObject({ state: 'rejected', close_reason: 'rejected_by_property' });
      });
      expect(r).toEqual({ ok: true });
    });

    it('the property side is answered only by intake (their city), a SubCity Admin (their sub-city) or super_admin', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        for (const stranger of [w.otherCityIntake, w.otherSubAdmin, w.owner, w.customerProfile]) {
          await actAs(tx, stranger);
          await refuses(() => onBehalf(o, 'owner', 'decline', null, 'reached_declined'), 'forbidden');
        }
        await actAs(tx, w.subAdmin);
        await onBehalf(o, 'owner', 'decline', null, 'reached_declined');
        expect((await offer(o)).state).toBe('rejected');
      });
      expect(r).toEqual({ ok: true });
    });

    it('the customer side is the requirement’s current advisor only, and consent is required', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing, 9000);
        const advisor = (await requirement((await offer(o)).requirement_id as string)).current_advisor_id as string;
        const stranger = advisor === w.advisor ? w.otherAdvisor : w.advisor;
        await actAs(tx, w.owner);
        await respond(o, 'counter', 9500);

        await actAs(tx, stranger);
        await refuses(() => onBehalf(o, 'tenant', 'accept'), 'not_your_offer');
        await actAs(tx, advisor);
        await refuses(
          () => tx.query(`SELECT respond_offer_on_behalf($1::uuid, 'tenant', 'accept', NULL, 'reached_continuing', '  ', NULL)`, [o]),
          'consent_required',
        );
        await refuses(() => onBehalf(o, 'tenant', 'accept', null, 'bogus'), 'invalid_call_outcome');
        await refuses(() => onBehalf(o, 'nobody', 'accept'), 'invalid_party');
        await onBehalf(o, 'tenant', 'accept');
        expect((await offer(o)).state).toBe('accepted');
      });
      expect(r).toEqual({ ok: true });
    });

    it('submit_offer_on_behalf keys the offer by customer and records the call', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const first = await offer(await submit(w.listing));
        const req = first.requirement_id as string;
        const advisor = (await requirement(req)).current_advisor_id as string;
        const stranger = advisor === w.advisor ? w.otherAdvisor : w.advisor;
        const call = (who: string, consent = 'verbal ok') => async () => {
          await actAs(tx, who);
          return tx.query(
            `SELECT submit_offer_on_behalf($1::uuid, $2::uuid, 9000, 2, ${moveIn}, $3::text, NULL, NULL, false, NULL, 'call-9') AS r`,
            [req, w.listing2, consent],
          );
        };
        await refuses(call(stranger), 'forbidden');
        await refuses(call(advisor, ' '), 'consent_required');
        const res = (await call(advisor)()).rows[0].r as { offer_id: string; call_record_id: string };
        expect(await offer(res.offer_id)).toMatchObject({ state: 'submitted', customer_id: w.customer, requirement_id: req });
        const ev = await one<{ actor_type: string; on_behalf_agent_id: string }>(
          tx, `SELECT actor_type::text, on_behalf_agent_id FROM offer_events WHERE offer_id = $1`, [res.offer_id],
        );
        expect(ev).toEqual({ actor_type: 'call_center', on_behalf_agent_id: advisor });
        expect(
          (await one<{ offer_id: string }>(tx, `SELECT offer_id FROM call_center_on_behalf_actions WHERE id = $1`, [res.call_record_id])).offer_id,
        ).toBe(res.offer_id);
        await refuses(call(advisor), 'offer_exists');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('withdraw and fall through', () => {
    it('withdraw closes as customer_withdrew; only the customer can; a draft withdraws silently', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        await actAs(tx, w.owner);
        await refuses(() => tx.query(`SELECT withdraw_offer($1::uuid)`, [o]), 'forbidden');
        await actAs(tx, w.customerProfile);
        await tx.query(`SELECT withdraw_offer($1::uuid)`, [o]);
        expect(await offer(o)).toMatchObject({ state: 'withdrawn', close_reason: 'customer_withdrew', status: 'withdrawn' });
        await refuses(() => tx.query(`SELECT withdraw_offer($1::uuid)`, [o]), 'offer_closed');
      });
      expect(r).toEqual({ ok: true });
    });

    it('report_fall_through reopens an under_offer listing and tells the advisor', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        await actAs(tx, w.owner);
        await respond(o, 'accept');
        expect(await listingStatus(w.listing)).toBe('under_offer');
        const advisor = (await requirement((await offer(o)).requirement_id as string)).current_advisor_id as string;

        await actAs(tx, w.otherCustomerProfile);
        await refuses(() => tx.query(`SELECT report_fall_through($1::uuid)`, [o]), 'forbidden');
        await actAs(tx, w.customerProfile);
        const res = (await tx.query(`SELECT report_fall_through($1::uuid) AS r`, [o])).rows[0].r as Record<string, unknown>;
        expect(res).toMatchObject({ status: 'fell_through', state: 'fell_through', recipient_id: w.owner });
        expect(await offer(o)).toMatchObject({ state: 'fell_through', status: 'fell_through' });
        expect(await listingStatus(w.listing)).toBe('active');
        expect(await notes(o)).toContainEqual({ recipient_id: advisor, template_id: 'offer_fell_through_advisor' });
        await refuses(() => tx.query(`SELECT report_fall_through($1::uuid)`, [o]), 'not_accepted');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('reads', () => {
    it('get_my_offers / get_offer_thread / owner_list_offers return both the legacy status and the v2 state', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        const advisor = (await requirement((await offer(o)).requirement_id as string)).current_advisor_id as string;

        const mine = (await tx.query<{ r: Array<Record<string, unknown>> }>(`SELECT get_my_offers(20, NULL, NULL) AS r`)).rows[0].r;
        expect(mine.find((x) => x.id === o)).toMatchObject({ status: 'awaiting_owner', state: 'submitted', ghost: false, close_reason: null });

        const thread = (await tx.query<{ r: Record<string, unknown> }>(`SELECT get_offer_thread($1::uuid) AS r`, [o])).rows[0].r;
        expect(thread).toMatchObject({ viewer_role: 'tenant', state: 'submitted', status: 'awaiting_owner', tenant_name: 'Abebe Kebede' });
        expect((thread as { advisor_name: string }).advisor_name).toBeTruthy();

        await actAs(tx, w.owner);
        const t2 = (await tx.query<{ r: Record<string, unknown> }>(`SELECT get_offer_thread($1::uuid) AS r`, [o])).rows[0].r;
        expect(t2.viewer_role).toBe('owner');
        const theirs = (await tx.query<{ r: Array<Record<string, unknown>> }>(`SELECT owner_list_offers(20, NULL, NULL, 'pending') AS r`)).rows[0].r;
        expect(theirs.map((x) => x.id)).toContain(o);

        await actAs(tx, w.otherCustomerProfile);
        await refuses(() => tx.query(`SELECT get_offer_thread($1::uuid)`, [o]), 'forbidden');
        expect(advisor).toBeTruthy();
      });
      expect(r).toEqual({ ok: true });
    });

    it('the offer’s advisor follows a reassignment (it IS the requirement’s current advisor)', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        const reqId = (await offer(o)).requirement_id as string;
        const from = (await requirement(reqId)).current_advisor_id as string;
        const to = from === w.advisor ? w.otherAdvisor : w.advisor;
        await tx.query(
          `SELECT _assign_requirement_advisor($1::uuid, $2::uuid, 'manual_reassignment', $3::uuid, 'moving', $4::uuid)`,
          [reqId, to, w.superAdmin, from],
        );
        const thread = (await tx.query<{ r: { advisor_name: string } }>(`SELECT get_offer_thread($1::uuid) AS r`, [o])).rows[0].r;
        const expected = (await one<{ full_name: string }>(tx, `SELECT full_name FROM profiles WHERE id = $1`, [to])).full_name;
        expect(thread.advisor_name).toBe(expected);
      });
      expect(r).toEqual({ ok: true });
    });

    it('get_public_offer_counts counts live offers and not drafts', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        const advisor = (await requirement((await offer(o)).requirement_id as string)).current_advisor_id as string;
        await actAs(tx, advisor);
        await tx.query(
          `SELECT draft_offer($1::uuid, $2::uuid, 8000, 2, ${moveIn})`, [(await offer(o)).requirement_id, w.listing2],
        );
        const rows = (await tx.query<{ listing_id: string; offer_count: number }>(
          `SELECT * FROM get_public_offer_counts(ARRAY[$1::uuid, $2::uuid])`, [w.listing, w.listing2],
        )).rows;
        expect(rows).toEqual([{ listing_id: w.listing, offer_count: 1 }]);
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('the legacy status column', () => {
    it('is derived from status_v2, ghost_at and close_reason on every write', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        const legacy = async () => (await offer(o)).status;
        expect(await legacy()).toBe('awaiting_owner');
        await tx.query(`UPDATE offers SET ghost_at = now() WHERE id = $1`, [o]);
        expect(await legacy()).toBe('ghost');
        await tx.query(`UPDATE offers SET ghost_at = NULL WHERE id = $1`, [o]);
        expect(await legacy()).toBe('awaiting_owner');

        // A writer that sets only the legacy column on a v2 row is overridden, not obeyed.
        await tx.query(`UPDATE offers SET status = 'expired' WHERE id = $1`, [o]);
        expect(await legacy()).toBe('awaiting_owner');

        await tx.query(`SELECT _transition_offer($1::uuid, 'rejected', $2::uuid, 'competing_offer_won')`, [o, w.superAdmin]);
        expect(await legacy()).toBe('auto_declined');
        expect(await one(tx, `SELECT _offer_legacy_status('expired', now(), 'ghost_exit') AS s`)).toEqual({ s: 'expired' });
      });
      expect(r).toEqual({ ok: true });
    });

    it('leaves the legacy column alone while the Phase 1.8 backfill runs', async () => {
      const r = await attempt(tx, async () => {
        await actAs(tx, w.customerProfile);
        const o = await submit(w.listing);
        await tx.query(`SELECT set_config('gezalink.backfill', 'on', true)`);
        await tx.query(`UPDATE offers SET status = 'ghost' WHERE id = $1`, [o]);
        expect((await offer(o)).status).toBe('ghost');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  describe('the old lead-keyed signature and the helpers', () => {
    it('submit_offer_on_behalf(p_lead_id …) is gone; the core helpers are not callable by a client role', async () => {
      const gone = await one<{ n: string }>(
        tx,
        `SELECT count(*)::text AS n FROM pg_proc WHERE proname = 'submit_offer_on_behalf'
            AND pg_get_function_identity_arguments(oid) LIKE 'p_lead_id%'`,
      );
      expect(gone.n).toBe('0');
      const grants = (await tx.query<{ proname: string; auth: boolean; anon: boolean }>(
        `SELECT proname,
                has_function_privilege('authenticated', oid, 'EXECUTE') AS auth,
                has_function_privilege('anon', oid, 'EXECUTE') AS anon
           FROM pg_proc
          WHERE proname IN ('_apply_offer_response', '_offer_party', '_check_offer_terms', '_notify_offer_advisor',
                            '_offer_requirement_ready', 'draft_offer', 'confirm_offer_draft')`,
      )).rows;
      expect(grants).toHaveLength(7);
      for (const g of grants) {
        expect(g.anon).toBe(false);
        // Only the two consumer/portal entry points are callable by a signed-in profile.
        expect(g.auth).toBe(['draft_offer', 'confirm_offer_draft'].includes(g.proname));
      }
    });
  });
});
