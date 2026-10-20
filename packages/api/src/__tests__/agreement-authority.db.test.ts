/**
 * Workflow rewrite, Phase 1.7 — agreement authority (D10)
 * (docs/new/implementation_plan/stage-1.md §Phase 1.7, `agreement-authority.db.test.ts`).
 *
 * The advisor captures; the designated closer finalizes:
 *   _agreement_capturers         current advisor, a completed showing's executor, the closer
 *   _require_agreement_capturer  create = any capturer; edit / tenant_signed = filled_by_id;
 *                                owner_signed / photo = filled_by_id or the closer
 *   _bind_agreement_code         the form's serial must be allocated to filled_by_id
 *   trg_agreement_rules (1.6)    filled_by_id / offer_id frozen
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

const STEPS = ['create', 'edit', 'tenant_signed', 'owner_signed', 'photo'] as const;

describeDb('Phase 1.7 agreement authority (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string; owner: string; advisor: string; subAdmin: string; broker: string;
    unrelatedBroker: string; superAdmin: string; intake: string; listing: string; customer: string;
    requirement: string; offer: string; showing: string; batch: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub);
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.broker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.unrelatedBroker = await staff.broker(tx, w.sub, w.subAdmin, 'premium');
      w.superAdmin = await profile(tx, 'super_admin');
      w.intake = await profile(tx, 'intake_agent');
      // The premium broker's listing: the broker is the designated closer.
      w.listing = await listing(tx, w.sub, w.owner, { broker: w.broker, status: 'under_offer' });
      await listing(tx, w.sub, w.owner, { broker: w.unrelatedBroker });

      w.customer = await id(tx, `INSERT INTO customers (full_name) VALUES ('T Customer') RETURNING id`);
      w.requirement = await id(
        tx,
        `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
         VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`,
        [w.customer, w.city, w.sub, w.advisor],
      );
      w.offer = await id(
        tx,
        `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
         VALUES ($1, 1, current_date, 10000, 10000, $2, $3, 'accepted') RETURNING id`,
        [w.listing, w.customer, w.requirement],
      );
      // The advisor ran the showing (F1): confirmed -> in_progress -> completed.
      w.showing = await id(
        tx,
        `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, scheduled_at)
         VALUES ($1, $2, $3, 'confirmed', $4, now() + interval '1 day') RETURNING id`,
        [w.listing, w.customer, w.requirement, w.advisor],
      );
      await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [w.showing, w.advisor]);
      await tx.query(`SELECT _transition_showing($1, 'completed', $2)`, [w.showing, w.advisor]);

      w.batch = await id(
        tx,
        `INSERT INTO agreement_code_batches (city_id, prefix, quantity, issued_by_id) VALUES ($1, 'T', 10, $2) RETURNING id`,
        [w.city, w.superAdmin],
      );
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  /**
   * A fresh accepted offer on the same listing for the same customer and requirement, so a
   * case can own an agreement of its own: since P2.2 an offer carries at most one
   * (uq_agreements_offer). The gates read the offer's status, backup flag and requirement,
   * all of which this clone shares with `w.offer`.
   */
  const freshOffer = () =>
    id(
      tx,
      `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
       VALUES ($1, 1, current_date, 10000, 10000, $2, $3, 'accepted') RETURNING id`,
      [w.listing, w.customer, w.requirement],
    );

  /**
   * A draft agreement filled by `filler` (what save_agreement_draft inserts), on `offer` or,
   * by default, on a fresh accepted offer.
   */
  const agreement = async (filler: string, status = 'filled', offer?: string) =>
    id(
      tx,
      `INSERT INTO agreements (listing_id, offer_id, status, filled_by_id, updated_at)
       VALUES ($1, $2, $3::"AgreementStatus", $4, now()) RETURNING id`,
      [w.listing, offer ?? (await freshOffer()), status, filler],
    );

  let serialSeq = 0;
  const code = (allocatedTo: string | null, status = 'allocated_to_actor') => {
    const serial = `T-${Date.now()}-${++serialSeq}`;
    return tx
      .query(
        `INSERT INTO agreement_codes (batch_id, serial_number, status, allocated_to_id, allocated_at)
         VALUES ($1, $2, $3::"AgreementCodeStatus", $4, CASE WHEN $4::uuid IS NOT NULL THEN now() END)`,
        [w.batch, serial, status, allocatedTo],
      )
      .then(() => serial);
  };

  const gate = async (who: string | null, agreementId: string, step: string) => {
    await actAs(tx, who);
    return tx.query(`SELECT _require_agreement_capturer($1, $2) AS id`, [agreementId, step]);
  };
  const bind = (agreementId: string, serial: string, actor = w.advisor) =>
    tx.query(`SELECT _bind_agreement_code($1, $2, $3) AS id`, [agreementId, serial, actor]);

  // -------------------------------------------------------------------------
  it('_agreement_capturers: the current advisor, the completed showing executor, the designated closer', async () => {
    const { rows } = await tx.query(`SELECT profile_id, basis FROM _agreement_capturers($1) ORDER BY basis`, [w.offer]);
    expect(rows).toEqual([
      { profile_id: w.advisor, basis: 'advisor' },
      { profile_id: w.broker, basis: 'closer' },
      { profile_id: w.advisor, basis: 'showing_executor' },
    ]);
  });

  it('the advisor who ran the showing creates, edits, records the tenant signature and the photo, and binds their own code', async () => {
    const r = await attempt(tx, async () => {
      const a = await agreement(w.advisor);
      for (const step of STEPS) {
        const { rows } = await gate(w.advisor, a, step);
        expect(rows[0].id, step).toBe(w.advisor);
      }
      await tx.query(`UPDATE agreements SET status = 'photo_uploaded' WHERE id = $1`, [a]);
      const serial = await code(w.advisor);
      const codeId = (await bind(a, serial)).rows[0].id;
      const c = await one<Record<string, unknown>>(
        tx,
        `SELECT status::text, agreement_id, bound_by_id, bound_at IS NOT NULL AS bound FROM agreement_codes WHERE id = $1`,
        [codeId],
      );
      expect(c).toEqual({ status: 'bound_to_agreement', agreement_id: a, bound_by_id: w.advisor, bound: true });
      const ev = await one<Record<string, unknown>>(
        tx,
        `SELECT actor_id, actor_role::text, type::text FROM agreement_events WHERE agreement_id = $1`,
        [a],
      );
      expect(ev).toEqual({ actor_id: w.advisor, actor_role: 'advisor', type: 'code_bound' });
      // Re-binding the same form is idempotent.
      expect((await bind(a, serial)).rows[0].id).toBe(codeId);
    });
    expect(r).toEqual({ ok: true });
  });

  it("an unrelated premium broker gets not_agreement_capturer on every step (today's hole)", async () => {
    const a = await (async () => {
      let v = '';
      await keep(tx, async () => {
        v = await agreement(w.advisor);
      });
      return v;
    })();
    for (const step of STEPS) {
      expect(await attempt(tx, () => gate(w.unrelatedBroker, a, step)), step).toEqual({
        ok: false, error: 'not_agreement_capturer',
      });
    }
    for (const outsider of [w.superAdmin, w.intake, w.subAdmin, null]) {
      expect(await attempt(tx, () => gate(outsider, a, 'create')), String(outsider)).toEqual({
        ok: false, error: 'not_agreement_capturer',
      });
    }
  });

  it('the designated closer records the owner signature and the photo on an advisor-captured agreement, but cannot edit it', async () => {
    const r = await attempt(tx, async () => {
      const a = await agreement(w.advisor, 'tenant_signed');
      expect((await gate(w.broker, a, 'owner_signed')).rows[0].id).toBe(w.broker);
      expect((await gate(w.broker, a, 'photo')).rows[0].id).toBe(w.broker);
      expect((await gate(w.broker, a, 'create')).rows[0].id).toBe(w.broker); // a capturer may start its own
    });
    expect(r).toEqual({ ok: true });
    for (const step of ['edit', 'tenant_signed']) {
      const denied = await attempt(tx, async () => gate(w.broker, await agreement(w.advisor), step));
      expect(denied, step).toEqual({ ok: false, error: 'not_agreement_capturer' });
    }
  });

  it('a code allocated to someone other than filled_by_id -> wrong_owner (the closer\'s own code included)', async () => {
    for (const holder of [w.broker, w.subAdmin, null]) {
      const r = await attempt(tx, async () => {
        const a = await agreement(w.advisor, 'photo_uploaded');
        await bind(a, await code(holder, holder ? 'allocated_to_actor' : 'issued'), w.broker);
      });
      expect(r, String(holder)).toEqual({ ok: false, error: 'wrong_owner' });
    }
  });

  it('an offer that is not accepted, or is backup-queued -> offer_not_accepted', async () => {
    const fellThrough = await attempt(tx, async () => {
      const a = await agreement(w.advisor, 'photo_uploaded', w.offer);
      const serial = await code(w.advisor);
      await tx.query(`SELECT set_config('gezalink.transition', 'offer', true)`);
      await tx.query(`UPDATE offers SET status = 'fell_through' WHERE id = $1`, [w.offer]);
      await tx.query(`SELECT set_config('gezalink.transition', '', true)`);
      await bind(a, serial);
    });
    expect(fellThrough).toEqual({ ok: false, error: 'offer_not_accepted' });

    const backup = await attempt(tx, async () => {
      const a = await agreement(w.advisor, 'photo_uploaded', w.offer);
      const serial = await code(w.advisor);
      await tx.query(`UPDATE offers SET backup_queued_at = now() WHERE id = $1`, [w.offer]);
      await bind(a, serial);
    });
    expect(backup).toEqual({ ok: false, error: 'offer_not_accepted' });

    for (const step of STEPS) {
      const r = await attempt(tx, async () => {
        const a = await agreement(w.advisor, 'filled', w.offer);
        await tx.query(`UPDATE offers SET backup_queued_at = now() WHERE id = $1`, [w.offer]);
        await gate(w.advisor, a, step);
      });
      expect(r, step).toEqual({ ok: false, error: 'offer_not_accepted' });
    }
    expect(await attempt(tx, () => tx.query(`SELECT * FROM _agreement_capturers('00000000-0000-0000-0000-000000000001')`))).toEqual({
      ok: false, error: 'offer_not_found',
    });
  });

  it('filled_by_id / offer_id update attempts -> agreement_frozen_field', async () => {
    const other = await (async () => {
      let v = '';
      await keep(tx, async () => {
        v = await id(
          tx,
          `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
           VALUES ($1, 1, current_date, 10000, 10000, $2, $3, 'accepted') RETURNING id`,
          [w.listing, w.customer, w.requirement],
        );
      });
      return v;
    })();
    const hijack = await attempt(tx, async () =>
      tx.query(`UPDATE agreements SET filled_by_id = $2 WHERE id = $1`, [await agreement(w.advisor), w.unrelatedBroker]),
    );
    expect(hijack).toEqual({ ok: false, error: 'agreement_frozen_field' });
    const reKey = await attempt(tx, async () =>
      tx.query(`UPDATE agreements SET offer_id = $2 WHERE id = $1`, [await agreement(w.advisor), other]),
    );
    expect(reKey).toEqual({ ok: false, error: 'agreement_frozen_field' });
  });

  it('code errors: unknown_code, code_voided, code_already_consumed (consumed, or bound elsewhere), agreement_not_ready, agreement_already_bound', async () => {
    const expectBind = async (label: string, prep: () => Promise<{ a: string; serial: string }>, error: string) => {
      const r = await attempt(tx, async () => {
        const { a, serial } = await prep();
        await bind(a, serial);
      });
      expect(r, label).toEqual({ ok: false, error });
    };

    await expectBind('unknown', async () => ({ a: await agreement(w.advisor, 'photo_uploaded'), serial: 'NOPE-404' }), 'unknown_code');
    await expectBind('voided', async () => {
      const serial = await code(w.advisor, 'voided');
      return { a: await agreement(w.advisor, 'photo_uploaded'), serial };
    }, 'code_voided');
    await expectBind('consumed', async () => {
      const done = await agreement(w.advisor, 'photo_uploaded');
      const serial = await code(w.advisor);
      await tx.query(
        `UPDATE agreement_codes SET status = 'consumed_on_deal', agreement_id = $2, consumed_at = now() WHERE serial_number = $1`,
        [serial, done],
      );
      return { a: await agreement(w.advisor, 'photo_uploaded'), serial };
    }, 'code_already_consumed');
    await expectBind('bound to another agreement', async () => {
      const first = await agreement(w.advisor, 'photo_uploaded');
      const serial = await code(w.advisor);
      await bind(first, serial);
      return { a: await agreement(w.advisor, 'photo_uploaded'), serial };
    }, 'code_already_consumed');
    await expectBind('not photographed yet', async () => ({
      a: await agreement(w.advisor, 'owner_signed'), serial: await code(w.advisor),
    }), 'agreement_not_ready');
    await expectBind('second code for one agreement', async () => {
      const a = await agreement(w.advisor, 'photo_uploaded');
      await bind(a, await code(w.advisor));
      return { a, serial: await code(w.advisor) };
    }, 'agreement_already_bound');
  });

  it('a capturer who is no longer active is refused', async () => {
    const r = await attempt(tx, async () => {
      const a = await agreement(w.advisor);
      await tx.query(`UPDATE profiles SET assignment_status = 'revoked' WHERE id = $1`, [w.advisor]);
      await gate(w.advisor, a, 'edit');
    });
    expect(r).toEqual({ ok: false, error: 'not_agreement_capturer' });
    const capturers = await attempt(tx, async () => {
      await tx.query(`UPDATE profiles SET assignment_status = 'blocked' WHERE id = $1`, [w.advisor]);
      const { rows } = await tx.query(`SELECT profile_id FROM _agreement_capturers($1)`, [w.offer]);
      expect(rows).toEqual([{ profile_id: w.broker }]);
    });
    expect(capturers).toEqual({ ok: true });
  });
});
