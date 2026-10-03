/**
 * Workflow rewrite, Phase 1.7 — showing executors (D6)
 * (docs/new/implementation_plan/stage-1.md §Phase 1.7, `showing-executor.db.test.ts`).
 *
 *   _executor_candidates        the pool: current advisor, premium broker, SubCity
 *                               Admin, City Admin, cover advisors; is_default = the cascade
 *   _assign_showing_executor    only a candidate (executor_not_eligible), only before
 *                               start (executor_frozen); moves the slot (slot_taken)
 *   _require_showing_executor   execution is an assignment, not a role (not_executor)
 *   executed_by_id              stamped by the start transition, = the executor
 *   ...and no candidate operation ever changes current_advisor_id.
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
  sanctioned,
  staff,
  type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

type Candidate = { profile_id: string; kind: string; tier: number; is_default: boolean; fallback_reason: string | null };

describeDb('Phase 1.7 showing executors (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string; sub2: string; otherCitySub: string;
    owner: string; advisor: string; cover: string; farAdvisor: string; blockedAdvisor: string;
    subAdmin: string; cityAdmin: string; broker: string; standardBroker: string; superAdmin: string;
    listing: string; plainListing: string; customer: string; requirement: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.sub2 = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub 2') RETURNING id`, [w.city]);
      const otherCity = await id(tx, `INSERT INTO cities (name) VALUES ('T Far ' || gen_random_uuid()) RETURNING id`);
      w.otherCitySub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Far Sub') RETURNING id`, [otherCity]);

      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub, 'active', 'T Owning Advisor');
      w.cover = await staff.advisor(tx, w.sub2, 'active', 'T Cover Advisor');
      w.farAdvisor = await staff.advisor(tx, w.otherCitySub, 'active', 'T Far Advisor');
      w.blockedAdvisor = await staff.advisor(tx, w.sub, 'blocked', 'T Blocked Advisor');
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.cityAdmin = await staff.cityAdmin(tx, w.city);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.standardBroker = await staff.broker(tx, w.sub, w.subAdmin, 'standard');
      w.superAdmin = await profile(tx, 'super_admin');

      w.listing = await listing(tx, w.sub, w.owner, { broker: w.broker });
      w.plainListing = await listing(tx, w.sub, w.owner, { broker: w.standardBroker });
      w.customer = await id(tx, `INSERT INTO customers (full_name) VALUES ('T Customer') RETURNING id`);
      w.requirement = await id(
        tx,
        `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
         VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`,
        [w.customer, w.city, w.sub, w.advisor],
      );
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const candidates = async (requirement: string | null, l: string) =>
    (await tx.query<Candidate>(`SELECT * FROM _executor_candidates($1, $2)`, [requirement, l])).rows;

  const newShowing = (executor: string | null, status = 'confirmed', l = w.listing) =>
    id(
      tx,
      `INSERT INTO showing_requests (listing_id, client_id, customer_id, requirement_id, status_v2, assigned_rep_id,
                                     scheduled_at)
       VALUES ($1, $2, $3, $4, $5::"ShowingStatusV2", $6, date_trunc('day', now()) + interval '3 days 9 hours')
       RETURNING id`,
      [l, w.owner, w.customer, w.requirement, status, executor],
    );

  const assign = (showing: string, executor: string, actor: string | null = w.advisor, slot: string | null = null) =>
    tx.query(`SELECT _assign_showing_executor($1, $2, $3, $4::timestamptz)`, [showing, executor, actor, slot]);

  const advisorOf = async () =>
    (await one<{ a: string }>(tx, `SELECT current_advisor_id AS a FROM property_requirements WHERE id = $1`, [w.requirement])).a;

  // -------------------------------------------------------------------------
  describe('_executor_candidates', () => {
    it('is the D6 pool, one row per person, the cascade pick marked default', async () => {
      const rows = await candidates(w.requirement, w.listing);
      expect(rows.map((r) => [r.kind, r.profile_id, r.tier, r.is_default])).toEqual([
        ['current_advisor', w.advisor, 0, false],
        ['premium_broker', w.broker, 1, true],
        ['subcity_admin', w.subAdmin, 2, false],
        ['city_admin', w.cityAdmin, 3, false],
        ['cover_advisor', w.cover, 4, false],
      ]);
      // Not in the pool: a blocked advisor, an advisor of another city, a standard
      // broker, super_admin, the owner.
      const ids = rows.map((r) => r.profile_id);
      for (const outsider of [w.blockedAdvisor, w.farAdvisor, w.standardBroker, w.superAdmin, w.owner]) {
        expect(ids).not.toContain(outsider);
      }
    });

    it('skips a blocked premium broker; the default falls back with the cascade reason', async () => {
      const r = await attempt(tx, async () => {
        await tx.query(`UPDATE local_broker_profiles SET assignment_status = 'blocked' WHERE id = $1`, [w.broker]);
        await tx.query(`UPDATE profiles SET assignment_status = 'blocked' WHERE id = $1`, [w.broker]);
        const rows = await candidates(w.requirement, w.listing);
        expect(rows.find((x) => x.profile_id === w.broker)).toBeUndefined();
        const dflt = rows.filter((x) => x.is_default);
        expect(dflt).toEqual([
          { profile_id: w.subAdmin, kind: 'subcity_admin', tier: 2, is_default: true,
            fallback_reason: 'Premium Broker blocked by City Admin' },
        ]);
      });
      expect(r).toEqual({ ok: true });
    });

    it('works without a requirement (no current-advisor tier) and for a non-premium listing', async () => {
      const rows = await candidates(null, w.plainListing);
      expect(rows.map((r) => r.kind)).toEqual(['subcity_admin', 'city_admin', 'cover_advisor', 'cover_advisor']);
      expect(rows.find((r) => r.is_default)?.profile_id).toBe(w.subAdmin);
    });
  });

  // -------------------------------------------------------------------------
  describe('_assign_showing_executor', () => {
    it('the owning advisor is a candidate and can be assigned; the slot moves to their calendar', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        const slot = await id(
          tx,
          `INSERT INTO calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
           SELECT $1, 'showing_scheduled', scheduled_at, scheduled_at + interval '3 hours', id
             FROM showing_requests WHERE id = $2 RETURNING id`,
          [w.subAdmin, s],
        );
        await assign(s, w.advisor, w.cityAdmin);

        const row = await one<Record<string, unknown>>(
          tx,
          `SELECT s.assigned_rep_id, s.assigned_subcity_admin_id, s.assigned_broker_id, c.owner_id AS slot_owner
             FROM showing_requests s JOIN calendar_slots c ON c.showing_request_id = s.id WHERE s.id = $1`,
          [s],
        );
        expect(row).toEqual({ assigned_rep_id: w.advisor, assigned_subcity_admin_id: null, assigned_broker_id: null, slot_owner: w.advisor });
        expect((await one<{ id: string }>(tx, `SELECT id FROM calendar_slots WHERE showing_request_id = $1`, [s])).id).toBe(slot);

        const audit = await one<Record<string, unknown>>(
          tx,
          `SELECT actor_id, old_value, new_value FROM audit_logs
            WHERE action = 'showing_executor_changed' AND entity_id = $1`,
          [s],
        );
        expect(audit).toEqual({
          actor_id: w.cityAdmin, old_value: { executor_id: w.subAdmin }, new_value: { executor_id: w.advisor },
        });
        // The actor setting is not left behind for later writes in the transaction.
        expect((await one<{ v: string }>(tx, `SELECT current_setting('gezalink.actor', true) AS v`)).v).toBe('');
        const notes = await tx.query<{ recipient_id: string; template_id: string }>(
          `SELECT recipient_id, template_id FROM in_app_notifications WHERE payload->>'showing_id' = $1 ORDER BY template_id`,
          [s],
        );
        expect(notes.rows).toEqual([
          { recipient_id: w.advisor, template_id: 'showing_executor_assigned' },
          { recipient_id: w.subAdmin, template_id: 'showing_executor_removed' },
        ]);
      });
      expect(r).toEqual({ ok: true });
    });

    it('mirrors a broker executor into the legacy assigned_broker_id (old start_broker_showing reads it)', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await assign(s, w.broker);
        expect(
          await one(tx, `SELECT assigned_rep_id, assigned_broker_id, assigned_subcity_admin_id FROM showing_requests WHERE id = $1`, [s]),
        ).toEqual({ assigned_rep_id: w.broker, assigned_broker_id: w.broker, assigned_subcity_admin_id: null });
        await assign(s, w.subAdmin);
        expect(
          await one(tx, `SELECT assigned_rep_id, assigned_broker_id, assigned_subcity_admin_id FROM showing_requests WHERE id = $1`, [s]),
        ).toEqual({ assigned_rep_id: w.subAdmin, assigned_broker_id: null, assigned_subcity_admin_id: w.subAdmin });
      });
      expect(r).toEqual({ ok: true });
    });

    it('a non-candidate -> executor_not_eligible', async () => {
      for (const outsider of [w.farAdvisor, w.blockedAdvisor, w.standardBroker, w.superAdmin, w.owner]) {
        const r = await attempt(tx, async () => assign(await newShowing(w.advisor), outsider));
        expect(r, outsider).toEqual({ ok: false, error: 'executor_not_eligible' });
      }
    });

    it('after the showing starts, an executor change -> executor_frozen (function and raw write alike)', async () => {
      const viaFunction = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [s, w.advisor]);
        await assign(s, w.subAdmin);
      });
      expect(viaFunction).toEqual({ ok: false, error: 'executor_frozen' });

      for (const status of ['completed', 'cancelled', 'no_show']) {
        const r = await attempt(tx, async () => assign(await newShowing(w.advisor, status), w.subAdmin));
        expect(r, status).toEqual({ ok: false, error: 'executor_frozen' });
      }

      const raw = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [s, w.advisor]);
        await tx.query(`UPDATE showing_requests SET assigned_rep_id = $2 WHERE id = $1`, [s, w.subAdmin]);
      });
      expect(raw).toEqual({ ok: false, error: 'executor_frozen' });
    });

    it("the new executor's calendar must be free at that time -> slot_taken", async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        await tx.query(
          `INSERT INTO calendar_slots (owner_id, slot_type, start_at, end_at)
           SELECT $1, 'personal_time', scheduled_at, scheduled_at + interval '3 hours' FROM showing_requests WHERE id = $2`,
          [w.subAdmin, s],
        );
        await assign(s, w.subAdmin);
      });
      expect(r).toEqual({ ok: false, error: 'slot_taken' });
    });

    it('can move the time on the same executor (reschedule) without an audit row', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.advisor);
        const next = (await one<{ t: string }>(tx, `SELECT (date_trunc('day', now()) + interval '4 days 14 hours')::text AS t`)).t;
        await assign(s, w.advisor, w.advisor, next);
        const row = await one<{ same: boolean; slots: number; audits: number }>(
          tx,
          `SELECT s.scheduled_at = $2::timestamptz AS same,
                  (SELECT count(*)::int FROM calendar_slots c WHERE c.showing_request_id = s.id AND c.start_at = $2::timestamptz) AS slots,
                  (SELECT count(*)::int FROM audit_logs a WHERE a.entity_id = s.id AND a.action = 'showing_executor_changed') AS audits
             FROM showing_requests s WHERE s.id = $1`,
          [s, next],
        );
        expect(row).toEqual({ same: true, slots: 1, audits: 0 });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('executed_by_id', () => {
    it('is stamped by the start transition and equals the executor', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [s, w.subAdmin]);
        expect((await one<{ e: string }>(tx, `SELECT executed_by_id AS e FROM showing_requests WHERE id = $1`, [s])).e).toBe(w.subAdmin);
      });
      expect(r).toEqual({ ok: true });
    });

    it('executed_by_id != executor -> executed_by_mismatch', async () => {
      const r = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await sanctioned(tx, 'showing', () =>
          tx.query(`UPDATE showing_requests SET status_v2 = 'in_progress', executed_by_id = $2 WHERE id = $1`, [s, w.advisor]),
        );
      });
      expect(r).toEqual({ ok: false, error: 'executed_by_mismatch' });
    });
  });

  // -------------------------------------------------------------------------
  describe('_require_showing_executor', () => {
    const gate = (s: string) => tx.query(`SELECT _require_showing_executor($1) AS id`, [s]);

    it('admits exactly the assigned executor, whatever their role', async () => {
      for (const executor of [w.advisor, w.broker, w.subAdmin, w.cityAdmin]) {
        const r = await attempt(tx, async () => {
          const s = await newShowing(executor);
          await actAs(tx, executor);
          const { rows } = await gate(s);
          expect(rows[0].id).toBe(executor);
        });
        expect(r, executor).toEqual({ ok: true });
      }
    });

    it('everyone else -> not_executor: another advisor, the owning advisor when delegated, super_admin, blocked executor, anonymous', async () => {
      const cases: Array<[string, string | null, string]> = [
        ['cover advisor', w.cover, w.subAdmin],
        ['owning advisor of a delegated showing', w.advisor, w.subAdmin],
        ['super_admin', w.superAdmin, w.subAdmin],
        ['anonymous', null, w.subAdmin],
      ];
      for (const [label, caller, executor] of cases) {
        const r = await attempt(tx, async () => {
          const s = await newShowing(executor);
          await actAs(tx, caller);
          await gate(s);
        });
        expect(r, label).toEqual({ ok: false, error: 'not_executor' });
      }
      const blocked = await attempt(tx, async () => {
        const s = await newShowing(w.subAdmin);
        await tx.query(`UPDATE profiles SET assignment_status = 'blocked' WHERE id = $1`, [w.subAdmin]);
        await actAs(tx, w.subAdmin);
        await gate(s);
      });
      expect(blocked).toEqual({ ok: false, error: 'not_executor' });
      const missing = await attempt(tx, async () => {
        await actAs(tx, w.advisor);
        await gate('00000000-0000-0000-0000-000000000001');
      });
      expect(missing).toEqual({ ok: false, error: 'not_executor' });
    });
  });

  // -------------------------------------------------------------------------
  it('no candidate operation changes current_advisor_id', async () => {
    const before = await advisorOf();
    const r = await attempt(tx, async () => {
      const s = await newShowing(w.advisor);
      await candidates(w.requirement, w.listing);
      await assign(s, w.subAdmin);
      await assign(s, w.cover);
      await assign(s, w.broker);
      await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [s, w.broker]);
      await actAs(tx, w.broker);
      await tx.query(`SELECT _require_showing_executor($1)`, [s]);
      await tx.query(`SELECT _transition_showing($1, 'completed', $2)`, [s, w.broker]);
      expect(await advisorOf()).toBe(before);
      const { rows } = await tx.query(
        `SELECT count(*)::int AS n FROM requirement_advisor_events WHERE requirement_id = $1`,
        [w.requirement],
      );
      expect(rows[0].n).toBe(0);
    });
    expect(r).toEqual({ ok: true });
    expect(await advisorOf()).toBe(w.advisor);
  });
});
