/**
 * Workflow rewrite, Phase 2.6 — showings
 * (docs/new/implementation_plan/stage-2.md §Phase 2.6, migration
 * 20261003140000_workflow_showings).
 *
 * The executor RPCs partner-app and the portal share, and the customer RPCs:
 *
 *   start / verify / complete   authorized by _require_showing_executor — an
 *                               assignment, not a role; super_admin is `not_executor`
 *   Scenario F1                 the advisor books AND executes; ownership and
 *                               requirement status do not move
 *   Scenario F2                 the advisor delegates; the executor runs it from
 *                               any role; the advisor is told
 *   outcomes                    no-show and owner-cancel leave the requirement active
 *   reschedule / cancel         one SQL implementation each
 *   customer RPCs               _actor_customer() + showing.customer_id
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

describeDb('Phase 2.6 showings (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string;
    owner: string; customerProfile: string; otherCustomerProfile: string;
    advisor: string; otherAdvisor: string; subAdmin: string; cityAdmin: string; broker: string; superAdmin: string;
    listing: string; customer: string; otherCustomer: string; requirement: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public._cancel_showing') IS NOT NULL AS ok`);
    if (!has.ok) {
      await closeRolledBackTx(tx);
      throw new Error('DATABASE_URL has no public._cancel_showing: apply migration 20261003140000_workflow_showings first.');
    }
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);

      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.customerProfile = await id(
        tx,
        `INSERT INTO profiles (id, full_name, role, phone_number) VALUES (gen_random_uuid(), 'Abebe Kebede', 'tenant', '+251911000001') RETURNING id`,
      );
      w.otherCustomerProfile = await profile(tx, 'tenant', 'T Other Customer');
      w.advisor = await staff.advisor(tx, w.sub, 'active', 'T Owning Advisor');
      w.otherAdvisor = await staff.advisor(tx, w.sub, 'active', 'T Other Advisor');
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.cityAdmin = await staff.cityAdmin(tx, w.city);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.superAdmin = await profile(tx, 'super_admin');
      w.listing = await listing(tx, w.sub, w.owner, { broker: w.broker });

      w.customer = await id(
        tx,
        `INSERT INTO customers (full_name, profile_id) VALUES ('Abebe Kebede', $1) RETURNING id`,
        [w.customerProfile],
      );
      await tx.query(
        `INSERT INTO customer_contacts (customer_id, kind, value, is_primary) VALUES ($1, 'phone', '+251911000001', true)`,
        [w.customer],
      );
      w.otherCustomer = await id(
        tx,
        `INSERT INTO customers (full_name, profile_id) VALUES ('T Other', $1) RETURNING id`,
        [w.otherCustomerProfile],
      );
      w.requirement = await id(
        tx,
        `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id,
                                            occupant_count)
         VALUES ($1, $2, $3, 'active', 'rent', $4, 3) RETURNING id`,
        [w.customer, w.city, w.sub, w.advisor],
      );
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  /** A confirmed showing for the requirement, with its calendar slot and a shortlist row. */
  const newShowing = async (executor: string, opts: { status?: string; offsetHours?: number; customer?: string; profile?: string } = {}) => {
    const customer = opts.customer ?? w.customer;
    const s = await id(
      tx,
      `INSERT INTO showing_requests (listing_id, client_id, customer_id, requirement_id, requested_by_id, status, status_v2,
                                     assigned_rep_id, verification_code, scheduled_at)
       VALUES ($1, $2, $3, $4, $5, 'scheduled', $6::"ShowingStatusV2", $7, '123456',
               date_trunc('day', now()) + interval '3 days 9 hours' + ($8 || ' hours')::interval)
       RETURNING id`,
      [w.listing, opts.profile ?? w.customerProfile, customer, customer === w.customer ? w.requirement : null, w.advisor,
       opts.status ?? 'confirmed', executor, String(opts.offsetHours ?? 0)],
    );
    await tx.query(
      `INSERT INTO calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
       SELECT $1, 'showing_scheduled', scheduled_at, scheduled_at + interval '3 hours', id FROM showing_requests WHERE id = $2`,
      [executor, s],
    );
    await tx.query(
      `INSERT INTO requirement_listings (requirement_id, listing_id, status, source, added_by_id)
       VALUES ($1, $2, 'suggested', 'advisor_match', $3) ON CONFLICT DO NOTHING`,
      [w.requirement, w.listing, w.advisor],
    );
    return s;
  };

  /** The call must raise `code`. A savepoint keeps the transaction usable for the next assertion. */
  const refuses = async (fn: () => Promise<unknown>, code: string) =>
    expect(await attempt(tx, fn)).toEqual({ ok: false, error: code });

  const start = (s: string, lat: number | null = null, lng: number | null = null) =>
    tx.query(`SELECT start_broker_showing($1::uuid, $2::numeric, $3::numeric) AS r`, [s, lat, lng]);
  const verify = (s: string, code: string) => tx.query(`SELECT verify_broker_showing_code($1::uuid, $2::text)`, [s, code]);
  const complete = (s: string, outcome: string, note: string | null = null) =>
    tx.query(`SELECT complete_broker_showing($1::uuid, $2::text, $3::text) AS r`, [s, outcome, note]);

  const showing = (s: string) =>
    one<Record<string, unknown>>(
      tx,
      `SELECT status, status_v2, outcome, outcome_v2, cancel_reason, executed_by_id, assigned_rep_id, started_at IS NOT NULL AS started
         FROM showing_requests WHERE id = $1`,
      [s],
    );
  const requirement = () =>
    one<{ status: string; current_advisor_id: string }>(
      tx,
      `SELECT status::text, current_advisor_id FROM property_requirements WHERE id = $1`,
      [w.requirement],
    );
  const notes = async (s: string) =>
    (await tx.query<{ recipient_id: string; template_id: string }>(
      `SELECT recipient_id, template_id FROM in_app_notifications WHERE payload->>'showing_id' = $1 ORDER BY template_id, recipient_id`,
      [s],
    )).rows;
  const shortlist = async () =>
    (await one<{ status: string }>(
      tx,
      `SELECT status::text FROM requirement_listings WHERE requirement_id = $1 AND listing_id = $2`,
      [w.requirement, w.listing],
    )).status;

  // -------------------------------------------------------------------------
  describe('Scenario F1 — the advisor books and executes', () => {
    it('starts (GPS), verifies the OTP and completes interested; ownership and requirement status do not move', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);

        const started = (await start(s, 9.03, 38.74)).rows[0].r as Record<string, unknown>;
        expect(started.fresh).toBe(true);
        expect(started.located).toBe(true);
        expect(await showing(s)).toMatchObject({
          status: 'in_progress', status_v2: 'in_progress', executed_by_id: w.advisor, assigned_rep_id: w.advisor, started: true,
        });

        await refuses(() => verify(s, '000000'), 'code_mismatch');
        await verify(s, '123456');
        const done = (await complete(s, 'interested')).rows[0].r;
        expect(done).toEqual({ ok: true, outcome: 'interested' });

        expect(await showing(s)).toMatchObject({
          status: 'completed', status_v2: 'completed', outcome: 'interested', outcome_v2: 'interested', executed_by_id: w.advisor,
        });
        expect(await shortlist()).toBe('interested');
        expect(await requirement()).toEqual({ status: 'active', current_advisor_id: w.advisor });
        // The tenant is told the representative arrived; the advisor, who ran it, gets no self-notification.
        const n = await notes(s);
        expect(n.filter((x) => x.recipient_id === w.advisor)).toEqual([]);
        expect(n).toContainEqual({ recipient_id: w.customerProfile, template_id: 'showing_started' });
      });
      expect(r).toEqual({ ok: true });
    });

    it('a repeat start is idempotent and does not overwrite the first evidence', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        const first = (await start(s, 9.03, 38.74)).rows[0].r as { started_at: string };
        const again = (await start(s, 1, 1)).rows[0].r as { started_at: string; fresh: boolean };
        expect(again.fresh).toBe(false);
        expect(new Date(again.started_at).getTime()).toBe(new Date(first.started_at).getTime());
        expect((await one<{ lat: string }>(tx, `SELECT start_lat::text AS lat FROM showing_requests WHERE id = $1`, [s])).lat).toBe('9.0300000');
      });
      expect(r).toEqual({ ok: true });
    });

    it('a start with no GPS still starts, flagged suspicious', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        await start(s);
        expect((await one<{ f: boolean }>(tx, `SELECT is_suspicious_location AS f FROM showing_requests WHERE id = $1`, [s])).f).toBe(true);
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('Scenario F2 — delegated', () => {
    for (const [label, getExecutor] of [
      ['a SubCity Admin', () => w.subAdmin],
      ['a City Admin', () => w.cityAdmin],
      ['a Premium Broker', () => w.broker],
    ] as const) {
      it(`${label} executes; the advisor keeps the requirement and is told the outcome`, async () => {
        const r = await attempt(tx, async () => {
          const executor = getExecutor();
          const s = await newShowing(executor);
          await actAs(tx, executor);
          await start(s, 9.03, 38.74);
          await verify(s, '123456');
          await complete(s, 'interested');

          expect(await showing(s)).toMatchObject({ status_v2: 'completed', executed_by_id: executor });
          expect(await requirement()).toEqual({ status: 'active', current_advisor_id: w.advisor });
          expect(await notes(s)).toContainEqual({ recipient_id: w.advisor, template_id: 'showing_outcome' });
        });
        expect(r).toEqual({ ok: true });
      });
    }

    it('needs_follow_up gives the advisor a 24-hour follow-up and leaves the shortlist row alone', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await actAs(tx, w.subAdmin);
        await start(s, 9.03, 38.74);
        await verify(s, '123456');
        await complete(s, 'needs_follow_up', 'wants to see the kitchen again');

        const f = await one<{ assigned_to_id: string; requirement_id: string; reason: string; hours: number; notes: string }>(
          tx,
          `SELECT assigned_to_id, requirement_id, reason::text, round(extract(epoch FROM (due_at - now())) / 3600)::int AS hours, notes
             FROM follow_ups WHERE requirement_id = $1`,
          [w.requirement],
        );
        expect(f).toEqual({
          assigned_to_id: w.advisor, requirement_id: w.requirement, reason: 'internal_follow_up', hours: 24,
          notes: 'wants to see the kitchen again',
        });
        expect(await shortlist()).toBe('suggested');
        expect(await showing(s)).toMatchObject({ status_v2: 'completed', outcome_v2: 'needs_follow_up' });
      });
      expect(r).toEqual({ ok: true });
    });

    it('not_interested marks the shortlist row rejected, and still never moves the requirement', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        await start(s, 9.03, 38.74);
        await verify(s, '123456');
        await complete(s, 'not_interested');
        expect(await shortlist()).toBe('rejected');
        expect(await requirement()).toEqual({ status: 'active', current_advisor_id: w.advisor });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('execution is an assignment, not a role', () => {
    it('a non-executor advisor -> not_executor on start, verify and complete', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await actAs(tx, w.otherAdvisor);
        await refuses(() => start(s), 'not_executor');
        await refuses(() => verify(s, '123456'), 'not_executor');
        await refuses(() => complete(s, 'interested'), 'not_executor');
        // ...and the booking advisor is not the executor either.
        await actAs(tx, w.advisor);
        await refuses(() => start(s), 'not_executor');
      });
      expect(r).toEqual({ ok: true });
    });

    it('super_admin is not an implicit executor -> not_executor', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.superAdmin);
        await refuses(() => start(s, 9.03, 38.74), 'not_executor');
        await refuses(() => tx.query(`SELECT get_broker_showing($1::uuid)`, [s]), 'not_executor');
      });
      expect(r).toEqual({ ok: true });
    });

    it('a blocked executor cannot execute', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.otherAdvisor);
        await tx.query(`UPDATE profiles SET assignment_status = 'blocked' WHERE id = $1`, [w.otherAdvisor]);
        await actAs(tx, w.otherAdvisor);
        await refuses(() => start(s), 'not_executor');
      });
      expect(r).toEqual({ ok: true });
    });

    it('completing before the start -> not_started; verifying before the start -> not_started', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        await refuses(() => complete(s, 'interested'), 'not_started');
        await refuses(() => verify(s, '123456'), 'not_started');
      });
      expect(r).toEqual({ ok: true });
    });

    it('a finished or cancelled showing cannot be started -> already_finished', async () => {
      for (const status of ['completed', 'cancelled', 'no_show']) {
        const r = await attempt(tx, async () => {
          const s = await newShowing(w.advisor, { status });
          await actAs(tx, w.advisor);
          await refuses(() => start(s), 'already_finished');
        });
        expect(r, status).toEqual({ ok: true });
      }
    });

    it('a showing still `requested` goes through confirmed on the way to in_progress', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor, { status: 'requested' });
        await actAs(tx, w.advisor);
        await start(s, 9.03, 38.74);
        expect(await showing(s)).toMatchObject({ status_v2: 'in_progress', executed_by_id: w.advisor });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('outcomes that are not a sale', () => {
    it('tenant_did_not_attend needs a reason and an unverified code; the requirement stays active', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        await start(s, 9.03, 38.74);
        await refuses(() => complete(s, 'tenant_did_not_attend'), 'reason_required');
        await complete(s, 'tenant_did_not_attend', 'not at the door after 30 minutes');

        expect(await showing(s)).toMatchObject({ status: 'completed', status_v2: 'no_show', outcome: 'tenant_did_not_attend', outcome_v2: null });
        expect(await requirement()).toEqual({ status: 'active', current_advisor_id: w.advisor });
        expect((await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM calendar_slots WHERE showing_request_id = $1`, [s])).n).toBe(0);
        expect(await shortlist()).toBe('suggested');
      });
      expect(r).toEqual({ ok: true });
    });

    it('a no-show after the code was verified -> invalid_input; any other outcome without a code -> code_required', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        await start(s, 9.03, 38.74);
        await refuses(() => complete(s, 'interested'), 'code_required');
        await verify(s, '123456');
        await refuses(() => complete(s, 'tenant_did_not_attend', 'x'), 'invalid_input');
        await refuses(() => complete(s, 'sold'), 'invalid_input');
      });
      expect(r).toEqual({ ok: true });
    });

    it('owner_cancelled cancels with the reason, frees the slot, forgets the listing check, keeps the requirement active', async () => {
      const r = await attempt(tx, async () => {
        await tx.query(`UPDATE listings SET last_verified_at = now() WHERE id = $1`, [w.listing]);
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        await start(s, 9.03, 38.74);
        await verify(s, '123456');
        await complete(s, 'owner_cancelled', 'the owner is away');

        expect(await showing(s)).toMatchObject({
          status: 'cancelled', status_v2: 'cancelled', cancel_reason: 'owner_cancelled', outcome: 'owner_cancelled',
        });
        expect((await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM calendar_slots WHERE showing_request_id = $1`, [s])).n).toBe(0);
        expect((await one<{ v: string | null }>(tx, `SELECT last_verified_at::text AS v FROM listings WHERE id = $1`, [w.listing])).v).toBeNull();
        expect(await requirement()).toEqual({ status: 'active', current_advisor_id: w.advisor });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('reschedule', () => {
    const slot = (days: number, hour: number) => `(date_trunc('day', now()) + interval '${days} days ${hour} hours')`;

    it('the executor moves the slot and scheduled_at together, any role; the customer is told', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await actAs(tx, w.subAdmin);
        await tx.query(
          `SELECT reschedule_broker_showing($1::uuid, (now() + interval '6 days')::date, 3)`, [s],
        );
        const row = await one<{ same: boolean; slots: number }>(
          tx,
          `SELECT s.scheduled_at = c.start_at AS same,
                  (SELECT count(*)::int FROM calendar_slots x WHERE x.showing_request_id = s.id) AS slots
             FROM showing_requests s JOIN calendar_slots c ON c.showing_request_id = s.id WHERE s.id = $1`,
          [s],
        );
        expect(row).toEqual({ same: true, slots: 1 });
        expect(await notes(s)).toContainEqual({ recipient_id: w.customerProfile, template_id: 'showing_rescheduled' });
        // The advisor who is not the mover hears about it too.
        expect(await notes(s)).toContainEqual({ recipient_id: w.advisor, template_id: 'showing_rescheduled_rep' });
      });
      expect(r).toEqual({ ok: true });
    });

    it('a non-executor -> not_executor (the old premium-only _can_reschedule is gone)', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await actAs(tx, w.otherAdvisor);
        await refuses(() => tx.query(`SELECT reschedule_broker_showing($1::uuid, (now() + interval '6 days')::date, 3)`, [s]), 'not_executor');
      });
      expect(r).toEqual({ ok: true });
    });

    it('a booked or blocked target -> slot_taken; after the start -> already_started', async () => {
      const taken = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await tx.query(
          `INSERT INTO calendar_slots (owner_id, slot_type, start_at, end_at) VALUES ($1, 'personal_time', ${slot(5, 14)}, ${slot(5, 17)})`,
          [w.advisor],
        );
        await tx.query(`SELECT _reschedule_showing($1::uuid, ${slot(5, 14)}, $2::uuid)`, [s, w.advisor]);
      });
      expect(taken).toEqual({ ok: false, error: 'slot_taken' });

      const started = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        await start(s, 9.03, 38.74);
        await tx.query(`SELECT _reschedule_showing($1::uuid, ${slot(5, 14)}, $2::uuid)`, [s, w.advisor]);
      });
      expect(started).toEqual({ ok: false, error: 'already_started' });
    });

    it('a booker (not the executor) can move it through the core function', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await tx.query(`SELECT _reschedule_showing($1::uuid, ${slot(5, 17)}, $2::uuid)`, [s, w.advisor]);
        expect((await one<{ ok: boolean }>(tx, `SELECT scheduled_at = ${slot(5, 17)} AS ok FROM showing_requests WHERE id = $1`, [s])).ok).toBe(true);
        // The executor hears about a move someone else made.
        expect(await notes(s)).toContainEqual({ recipient_id: w.subAdmin, template_id: 'showing_rescheduled_rep' });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('cancellation — one implementation', () => {
    it('the customer cancels their own showing before it starts; slot freed; executor and advisor told', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await actAs(tx, w.customerProfile);
        expect((await tx.query(`SELECT cancel_showing($1::uuid) AS r`, [s])).rows[0].r).toEqual({ ok: true });
        expect(await showing(s)).toMatchObject({ status: 'cancelled', status_v2: 'cancelled', cancel_reason: 'customer_cancelled' });
        expect((await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM calendar_slots WHERE showing_request_id = $1`, [s])).n).toBe(0);
        const n = await notes(s);
        expect(n).toContainEqual({ recipient_id: w.subAdmin, template_id: 'showing_cancelled' });
        expect(n).toContainEqual({ recipient_id: w.advisor, template_id: 'showing_cancelled' });
        // The customer did it; they are not told.
        expect(n.filter((x) => x.recipient_id === w.customerProfile)).toEqual([]);
        expect(await requirement()).toEqual({ status: 'active', current_advisor_id: w.advisor });
      });
      expect(r).toEqual({ ok: true });
    });

    it('once in_progress -> showing_not_cancellable', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        await start(s, 9.03, 38.74);
        await actAs(tx, w.customerProfile);
        await refuses(() => tx.query(`SELECT cancel_showing($1::uuid)`, [s]), 'showing_not_cancellable');
      });
      expect(r).toEqual({ ok: true });
    });

    it("someone else's showing -> not_found; a guest -> unauthenticated", async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.otherCustomerProfile);
        await refuses(() => tx.query(`SELECT cancel_showing($1::uuid)`, [s]), 'not_found');
        await refuses(() => tx.query(`SELECT confirm_showing($1::uuid)`, [s]), 'not_found');
        await actAs(tx, null);
        await refuses(() => tx.query(`SELECT cancel_showing($1::uuid)`, [s]), 'unauthenticated');
      });
      expect(r).toEqual({ ok: true });
    });

    it('confirm_showing sets client_confirmed for the customer who owns it', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await actAs(tx, w.customerProfile);
        await tx.query(`SELECT confirm_showing($1::uuid)`, [s]);
        expect((await one<{ c: boolean }>(tx, `SELECT client_confirmed AS c FROM showing_requests WHERE id = $1`, [s])).c).toBe(true);
      });
      expect(r).toEqual({ ok: true });
    });

    it('_cancel_showing refuses a finished showing, and takes every system reason', async () => {
      const finished = await attempt(tx, async () => {
        const s = await newShowing(w.advisor, { status: 'completed' });
        await tx.query(`SELECT _cancel_showing($1::uuid, 'executor_unavailable'::"ShowingCancelReason", $2::uuid, null)`, [s, w.advisor]);
      });
      expect(finished).toEqual({ ok: false, error: 'showing_not_cancellable' });

      for (const reason of ['listing_unavailable', 'requirement_closed', 'executor_unavailable']) {
        const r = await attempt(tx, async () => {
          const s = await newShowing(w.advisor);
          await tx.query(`SELECT _cancel_showing($1::uuid, $2::"ShowingCancelReason", $3::uuid, null)`, [s, reason, w.cityAdmin]);
          expect(await showing(s)).toMatchObject({ status: 'cancelled', status_v2: 'cancelled', cancel_reason: reason });
        });
        expect(r, reason).toEqual({ ok: true });
      }
    });

    it('bypassed maps to the legacy `bypassed` status', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await tx.query(`SELECT _cancel_showing($1::uuid, 'bypassed'::"ShowingCancelReason", $2::uuid, 'went direct')`, [s, w.cityAdmin]);
        expect(await showing(s)).toMatchObject({ status: 'bypassed', status_v2: 'cancelled', cancel_reason: 'bypassed' });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('executor reassignment never touches the requirement', () => {
    it('advisor -> SubCity Admin before the start: slot moves, audit row written, requirement untouched; after -> executor_frozen', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await tx.query(`SELECT _assign_showing_executor($1::uuid, $2::uuid, $3::uuid, null)`, [s, w.subAdmin, w.advisor]);
        expect((await one<{ o: string }>(tx, `SELECT owner_id AS o FROM calendar_slots WHERE showing_request_id = $1`, [s])).o).toBe(w.subAdmin);
        expect((await one<{ n: number }>(
          tx, `SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1 AND action = 'showing_executor_changed'`, [s],
        )).n).toBe(1);
        expect(await requirement()).toEqual({ status: 'active', current_advisor_id: w.advisor });

        await actAs(tx, w.subAdmin);
        await start(s, 9.03, 38.74);
        await refuses(
          () => tx.query(`SELECT _assign_showing_executor($1::uuid, $2::uuid, $3::uuid, null)`, [s, w.advisor, w.advisor]),
          'executor_frozen',
        );
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('reads', () => {
    it('get_broker_showing: first name only, no phone before the OTP, the advisor omitted when the executor is the advisor', async () => {
      const r = await attempt(tx, async () => {
        const mine = await newShowing(w.advisor);
        await actAs(tx, w.advisor);
        const own = (await tx.query(`SELECT get_broker_showing($1::uuid) AS r`, [mine])).rows[0].r as Record<string, unknown>;
        expect(own).toMatchObject({
          customer_first_name: 'Abebe', tenant_name: 'Abebe', tenant_phone: null, advisor: null,
          requirement: { occupants: 3 },
        });

        const delegated = await newShowing(w.subAdmin, { offsetHours: 3 });
        await actAs(tx, w.subAdmin);
        const theirs = (await tx.query(`SELECT get_broker_showing($1::uuid) AS r`, [delegated])).rows[0].r as Record<string, unknown>;
        expect(theirs.advisor).toEqual({ id: w.advisor, name: 'T Owning Advisor', phone: null });
        expect(theirs.tenant_phone).toBeNull();

        await start(delegated, 9.03, 38.74);
        await verify(delegated, '123456');
        const after = (await tx.query(`SELECT get_broker_showing($1::uuid) AS r`, [delegated])).rows[0].r as Record<string, unknown>;
        expect(after).toMatchObject({ code_verified: true, tenant_phone: '+251911000001' });
      });
      expect(r).toEqual({ ok: true });
    });

    it("get_my_appointments is the customer's, with the advisor and the executor", async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await actAs(tx, w.customerProfile);
        const rows = (await tx.query(`SELECT get_my_appointments() AS r`)).rows[0].r as Array<Record<string, unknown>>;
        const mine = rows.find((x) => x.server_id === s);
        expect(mine).toMatchObject({
          status: 'scheduled', status_v2: 'confirmed', cancel_reason: null,
          advisor: { name: 'T Owning Advisor' }, executor_name: 'T SubCity Admin',
        });

        await actAs(tx, w.otherCustomerProfile);
        const others = (await tx.query(`SELECT get_my_appointments() AS r`)).rows[0].r as Array<Record<string, unknown>>;
        expect(others.find((x) => x.server_id === s)).toBeUndefined();
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('calendar RPCs are the broker calendar', () => {
    it('list / block / unblock need a broker; an advisor or admin -> not_broker', async () => {
      const r = await attempt(tx, async () => {
        for (const who of [w.advisor, w.subAdmin, w.cityAdmin, w.superAdmin]) {
          await actAs(tx, who);
          await refuses(() => tx.query(`SELECT list_broker_slots(now()::date, (now() + interval '3 days')::date)`), 'not_broker');
          await refuses(() => tx.query(`SELECT block_broker_slot((now() + interval '3 days')::date, 1, 'personal_time')`), 'not_broker');
        }
        await actAs(tx, w.broker);
        await tx.query(`SELECT list_broker_slots(now()::date, (now() + interval '3 days')::date)`);
        const blocked = (await tx.query(`SELECT block_broker_slot((now() + interval '3 days')::date, 1, 'personal_time') AS r`)).rows[0].r as { id: string };
        await tx.query(`SELECT unblock_broker_slot($1::uuid)`, [blocked.id]);
      });
      expect(r).toEqual({ ok: true });
    });

    it('notify_overdue_showings notifies the executor of any role for a showing past its slot', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor, { offsetHours: -24 * 10 });
        await tx.query(`UPDATE calendar_slots SET end_at = now() - interval '1 hour' WHERE showing_request_id = $1`, [s]);
        await actAs(tx, w.advisor);
        const out = (await tx.query(`SELECT notify_overdue_showings() AS r`)).rows[0].r as { notified: number };
        expect(out.notified).toBeGreaterThanOrEqual(1);
        expect(await notes(s)).toContainEqual({ recipient_id: w.advisor, template_id: 'showing_overdue' });

        await actAs(tx, w.otherCustomerProfile);
        await refuses(() => tx.query(`SELECT notify_overdue_showings()`), 'not_executor');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('removals', () => {
    it('request_showing, _can_reschedule and (since 2.8) _require_scheduler are gone', async () => {
      const row = await one<{ rs: boolean; cr: boolean; sched: boolean; cancel: boolean; resch: boolean }>(
        tx,
        `SELECT to_regproc('public.request_showing') IS NOT NULL AS rs,
                to_regproc('public._can_reschedule') IS NOT NULL AS cr,
                to_regproc('public._require_scheduler') IS NOT NULL AS sched,
                to_regproc('public._cancel_showing') IS NOT NULL AS cancel,
                to_regproc('public._reschedule_showing') IS NOT NULL AS resch`,
      );
      expect(row).toEqual({ rs: false, cr: false, sched: false, cancel: true, resch: true });
    });

    it('the two new core functions are service_role only', async () => {
      const rows = await tx.query<{ fn: string; anon: boolean; authed: boolean; service: boolean }>(
        `SELECT p.proname AS fn,
                has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authed,
                has_function_privilege('service_role', p.oid, 'EXECUTE') AS service
           FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
            AND p.proname IN ('_cancel_showing', '_reschedule_showing') ORDER BY 1`,
      );
      expect(rows.rows).toEqual([
        { fn: '_cancel_showing', anon: false, authed: false, service: true },
        { fn: '_reschedule_showing', anon: false, authed: false, service: true },
      ]);
    });
  });
});
