/**
 * Workflow rewrite, Phase 1.6 — the "other integrity triggers"
 * (docs/new/implementation_plan/stage-1.md §Phase 1.6, second table).
 *
 *   trg_showing_executor_rules / _audit   D6 executor freeze, executed_by_id rules, audit
 *   trg_requirement_touch_*               the expiry clock (greatest, not now())
 *   trg_audit_legacy_actions              created DISABLED until Stage 2
 *   trg_agreement_rules                   D10 filled_by_id / offer_id frozen once set
 *   trg_customer_merged_readonly_*        no new work on a merged customer
 *   trg_customer_blocked_*                no SELF-SERVE work for a blocked customer
 *
 * Needs a database (see db-harness.ts). Every write is rolled back.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  attempt,
  baseFixture,
  closeRolledBackTx,
  hasDatabase,
  id,
  keep,
  one,
  openRolledBackTx,
  sanctioned,
  type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('Phase 1.6 integrity triggers (needs DATABASE_URL)', () => {
  let tx: Tx;
  let fx: Awaited<ReturnType<typeof baseFixture>>;
  let rep: string;
  let rep2: string;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      fx = await baseFixture(tx);
      rep = await id(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Rep', 'advisor') RETURNING id`);
      rep2 = await id(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Rep2', 'subcity_admin') RETURNING id`);
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const showing = (opts: { status?: string; statusV2?: string | null; executor?: string | null } = {}) =>
    id(
      tx,
      `INSERT INTO showing_requests (listing_id, client_id, status, status_v2, assigned_rep_id)
       VALUES ($1, $2, $3::"ShowingStatus", $4::"ShowingStatusV2", $5) RETURNING id`,
      [fx.listingA, fx.other, opts.status ?? 'requested', opts.statusV2 ?? null, opts.executor ?? null],
    );

  const requirement = (customer = fx.customer) =>
    id(tx, `INSERT INTO property_requirements (customer_id, city_id) VALUES ($1, $2) RETURNING id`, [customer, fx.city]);

  const offer = (customer: string | null = fx.customer, requirementId: string | null = null) =>
    id(
      tx,
      `INSERT INTO offers (listing_id, tenant_id, occupant_count, move_in_date, initial_amount, current_amount,
                           customer_id, requirement_id)
       VALUES ($1, $2, 1, current_date, 10000, 10000, $3, $4) RETURNING id`,
      [fx.listingA, fx.other, customer, requirementId],
    );

  // -------------------------------------------------------------------------
  describe('trg_showing_executor_rules (D6)', () => {
    it('the executor may change while requested/confirmed', async () => {
      for (const statusV2 of ['requested', 'confirmed', null]) {
        const r = await attempt(tx, async () => {
          const s = await showing({ statusV2, status: statusV2 === null ? 'scheduled' : 'requested', executor: rep });
          await tx.query(`UPDATE showing_requests SET assigned_rep_id = $2 WHERE id = $1`, [s, rep2]);
        });
        expect(r, `status_v2=${statusV2}`).toEqual({ ok: true });
      }
    });

    it('is frozen once started or terminal, judged on status_v2 OR the legacy status', async () => {
      const cases: Array<{ status?: string; statusV2?: string | null }> = [
        { statusV2: 'in_progress' },
        { statusV2: 'completed' },
        { statusV2: 'cancelled' },
        { statusV2: 'no_show' },
        { status: 'in_progress' },
        { status: 'completed' },
        { status: 'cancelled' },
        { status: 'bypassed' },
      ];
      for (const c of cases) {
        const r = await attempt(tx, async () => {
          const s = await showing({ ...c, executor: rep });
          await tx.query(`UPDATE showing_requests SET assigned_rep_id = $2 WHERE id = $1`, [s, rep2]);
        });
        expect(r, JSON.stringify(c)).toEqual({ ok: false, error: 'executor_frozen' });
      }
    });

    it('cannot be changed in the same statement that starts the showing', async () => {
      const r = await attempt(tx, async () => {
        const s = await showing({ statusV2: 'confirmed', executor: rep });
        await sanctioned(tx, 'showing', () =>
          tx.query(`UPDATE showing_requests SET status_v2 = 'in_progress', assigned_rep_id = $2 WHERE id = $1`, [s, rep2]),
        );
      });
      expect(r).toEqual({ ok: false, error: 'executor_frozen' });
    });

    it('executed_by_id is stamped on the start, to the executor', async () => {
      const r = await attempt(tx, async () => {
        const s = await showing({ statusV2: 'confirmed', executor: rep });
        await sanctioned(tx, 'showing', () =>
          tx.query(`UPDATE showing_requests SET status_v2 = 'in_progress', executed_by_id = $2 WHERE id = $1`, [s, rep]),
        );
      });
      expect(r).toEqual({ ok: true });
    });

    it('executed_by_id != executor at the start -> executed_by_mismatch', async () => {
      const r = await attempt(tx, async () => {
        const s = await showing({ statusV2: 'confirmed', executor: rep });
        await sanctioned(tx, 'showing', () =>
          tx.query(`UPDATE showing_requests SET status_v2 = 'in_progress', executed_by_id = $2 WHERE id = $1`, [s, rep2]),
        );
      });
      expect(r).toEqual({ ok: false, error: 'executed_by_mismatch' });
    });

    it('executed_by_id outside the start -> executed_by_mismatch (even with the legacy status started)', async () => {
      for (const c of [{ statusV2: 'confirmed' }, { statusV2: 'completed' }, { status: 'in_progress' }]) {
        const r = await attempt(tx, async () => {
          const s = await showing({ ...c, executor: rep });
          await tx.query(`UPDATE showing_requests SET executed_by_id = $2 WHERE id = $1`, [s, rep]);
        });
        expect(r, JSON.stringify(c)).toEqual({ ok: false, error: 'executed_by_mismatch' });
      }
    });

    it('the Phase 1.8 backfill flag may stamp a long-started showing, still only to the executor', async () => {
      const ok = await attempt(tx, async () => {
        await tx.query(`SELECT set_config('gezalink.backfill', 'on', true)`);
        const s = await showing({ status: 'completed', executor: rep });
        await tx.query(`UPDATE showing_requests SET executed_by_id = $2 WHERE id = $1`, [s, rep]);
      });
      expect(ok).toEqual({ ok: true });

      const wrong = await attempt(tx, async () => {
        await tx.query(`SELECT set_config('gezalink.backfill', 'on', true)`);
        const s = await showing({ status: 'completed', executor: rep });
        await tx.query(`UPDATE showing_requests SET executed_by_id = $2 WHERE id = $1`, [s, rep2]);
      });
      expect(wrong).toEqual({ ok: false, error: 'executed_by_mismatch' });
    });

    it('executed_by_id never changes once set -> executed_by_frozen', async () => {
      for (const to of ['rep2', null] as const) {
        const r = await attempt(tx, async () => {
          const s = await showing({ statusV2: 'confirmed', executor: rep });
          await sanctioned(tx, 'showing', () =>
            tx.query(`UPDATE showing_requests SET status_v2 = 'in_progress', executed_by_id = $2 WHERE id = $1`, [s, rep]),
          );
          await tx.query(`UPDATE showing_requests SET executed_by_id = $2 WHERE id = $1`, [s, to === 'rep2' ? rep2 : null]);
        });
        expect(r, `-> ${to}`).toEqual({ ok: false, error: 'executed_by_frozen' });
      }
    });

    it("the columns still follow their own FK action when the executor's profile is deleted", async () => {
      const r = await attempt(tx, async () => {
        const gone = await id(tx, `INSERT INTO profiles (id, full_name) VALUES (gen_random_uuid(), 'T Gone') RETURNING id`);
        const s = await showing({ statusV2: 'confirmed', executor: gone });
        await sanctioned(tx, 'showing', () =>
          tx.query(`UPDATE showing_requests SET status_v2 = 'in_progress', executed_by_id = $2 WHERE id = $1`, [s, gone]),
        );
        await tx.query(`DELETE FROM profiles WHERE id = $1`, [gone]);
        const row = await one<{ a: string | null; e: string | null }>(
          tx,
          `SELECT assigned_rep_id AS a, executed_by_id AS e FROM showing_requests WHERE id = $1`,
          [s],
        );
        expect(row).toEqual({ a: null, e: null });
      });
      expect(r).toEqual({ ok: true });
    });

    it('never touches property_requirements', async () => {
      const r = await attempt(tx, async () => {
        const req = await requirement();
        await tx.query(`UPDATE property_requirements SET current_advisor_id = $2 WHERE id = $1`, [req, fx.advisor]);
        const before = await one(tx, `SELECT to_jsonb(r) AS j FROM property_requirements r WHERE id = $1`, [req]);
        const s = await id(
          tx,
          `INSERT INTO showing_requests (listing_id, client_id, customer_id, requirement_id, status_v2, assigned_rep_id, created_at)
           VALUES ($1, $2, $3, $4, 'confirmed', $5, '2000-01-01') RETURNING id`,
          [fx.listingA, fx.other, fx.customer, req, rep],
        );
        await tx.query(`UPDATE showing_requests SET assigned_rep_id = $2 WHERE id = $1`, [s, rep2]);
        await sanctioned(tx, 'showing', () =>
          tx.query(`UPDATE showing_requests SET status_v2 = 'in_progress', executed_by_id = $2 WHERE id = $1`, [s, rep2]),
        );
        const after = await one(tx, `SELECT to_jsonb(r) AS j FROM property_requirements r WHERE id = $1`, [req]);
        expect(after).toEqual(before);
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('trg_showing_executor_audit', () => {
    const auditFor = (s: string) =>
      tx.query<{ actor_id: string | null; old_value: unknown; new_value: unknown }>(
        `SELECT actor_id, old_value, new_value FROM audit_logs
          WHERE action = 'showing_executor_changed' AND entity_type = 'showing_request' AND entity_id = $1`,
        [s],
      );

    it('writes one row per executor change, actor from gezalink.actor', async () => {
      const r = await attempt(tx, async () => {
        await tx.query(`SELECT set_config('gezalink.actor', $1, true)`, [fx.advisor]);
        const s = await showing({ statusV2: 'requested', executor: rep });
        await tx.query(`UPDATE showing_requests SET assigned_rep_id = $2 WHERE id = $1`, [s, rep2]);
        await tx.query(`UPDATE showing_requests SET scheduled_at = now() WHERE id = $1`, [s]); // not an executor change
        const { rows } = await auditFor(s);
        expect(rows).toEqual([
          { actor_id: fx.advisor, old_value: { executor_id: rep }, new_value: { executor_id: rep2 } },
        ]);
      });
      expect(r).toEqual({ ok: true });
    });

    it('falls back to auth.uid(), then to NULL (system)', async () => {
      const r = await attempt(tx, async () => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: fx.other })]);
        const s1 = await showing({ executor: rep });
        await tx.query(`UPDATE showing_requests SET assigned_rep_id = NULL WHERE id = $1`, [s1]);
        expect((await auditFor(s1)).rows.map((x) => x.actor_id)).toEqual([fx.other]);

        await tx.query(`SELECT set_config('request.jwt.claims', '', true)`);
        await tx.query(`SELECT set_config('gezalink.actor', 'not-a-uuid', true)`);
        const s2 = await showing({ executor: rep });
        await tx.query(`UPDATE showing_requests SET assigned_rep_id = $2 WHERE id = $1`, [s2, rep2]);
        expect((await auditFor(s2)).rows.map((x) => x.actor_id)).toEqual([null]);
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('trg_requirement_touch', () => {
    const lastActivity = async (req: string) =>
      (await one<{ t: Date }>(tx, `SELECT last_activity_at AS t FROM property_requirements WHERE id = $1`, [req])).t.toISOString();

    it('activities, inquiries, showings and offer events move last_activity_at forward, never back', async () => {
      const r = await attempt(tx, async () => {
        const req = await requirement();
        await tx.query(`UPDATE property_requirements SET last_activity_at = '2026-01-01T00:00:00Z' WHERE id = $1`, [req]);

        // Every insert below carries an explicit, back-dated `created_at`, which
        // is the ONLY way to observe "forward, never back" — so this case has to
        // run under the backfill flag. Phase 1.8's `fn_guard_backfill_only`
        // (added after this suite was written) refuses a back-dated `created_at`
        // on activities, inquiries and advisor events outside it, and live code
        // never sets the column, so the flag is not a loosening: it is the one
        // caller the trigger exists for. Rolled back with the savepoint.
        await tx.query(`SELECT set_config('gezalink.backfill', 'on', true)`);

        // Back-dated history (the backfill's case) keeps the newer clock.
        await tx.query(
          `INSERT INTO activities (customer_id, requirement_id, type, body, created_at)
           VALUES ($1, $2, 'note', 'old', '2025-06-01T00:00:00Z')`,
          [fx.customer, req],
        );
        expect(await lastActivity(req)).toBe('2026-01-01T00:00:00.000Z');

        await tx.query(
          `INSERT INTO activities (customer_id, requirement_id, type, body, created_at)
           VALUES ($1, $2, 'note', 'newer', '2026-02-01T00:00:00Z')`,
          [fx.customer, req],
        );
        expect(await lastActivity(req)).toBe('2026-02-01T00:00:00.000Z');

        await tx.query(
          `INSERT INTO inquiries (channel, customer_id, requirement_id, created_at)
           VALUES ('phone_call', $1, $2, '2026-03-01T00:00:00Z')`,
          [fx.customer, req],
        );
        expect(await lastActivity(req)).toBe('2026-03-01T00:00:00.000Z');

        await tx.query(
          `INSERT INTO showing_requests (listing_id, client_id, customer_id, requirement_id, created_at)
           VALUES ($1, $2, $3, $4, '2026-04-01T00:00:00Z')`,
          [fx.listingA, fx.other, fx.customer, req],
        );
        expect(await lastActivity(req)).toBe('2026-04-01T00:00:00.000Z');

        const o = await offer(fx.customer, req);
        await tx.query(
          `INSERT INTO offer_events (offer_id, actor_id, actor_role, type, created_at)
           VALUES ($1, $2, 'tenant', 'offer', '2026-05-01T00:00:00Z')`,
          [o, fx.other],
        );
        expect(await lastActivity(req)).toBe('2026-05-01T00:00:00.000Z');
      });
      expect(r).toEqual({ ok: true });
    });

    it('leaves other requirements alone, and ignores rows without one', async () => {
      const r = await attempt(tx, async () => {
        const req = await requirement();
        await tx.query(`UPDATE property_requirements SET last_activity_at = '2026-01-01T00:00:00Z' WHERE id = $1`, [req]);
        const other = await requirement();
        await tx.query(
          `INSERT INTO activities (customer_id, requirement_id, type, body) VALUES ($1, $2, 'note', 'x')`,
          [fx.customer, other],
        );
        await tx.query(`INSERT INTO activities (customer_id, type, body) VALUES ($1, 'note', 'x')`, [fx.customer]);
        const o = await offer(null);
        await tx.query(`INSERT INTO offer_events (offer_id, actor_id, actor_role, type) VALUES ($1, $2, 'tenant', 'offer')`, [
          o,
          fx.other,
        ]);
        expect(await lastActivity(req)).toBe('2026-01-01T00:00:00.000Z');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('trg_audit_legacy_actions', () => {
    it('exists but is DISABLED until Stage 2, so legacy CRM audit writes still succeed', async () => {
      const t = await one<{ tgenabled: string }>(
        tx,
        `SELECT tgenabled FROM pg_trigger WHERE tgname = 'trg_audit_legacy_actions' AND tgrelid = 'public.audit_logs'::regclass`,
      );
      expect(t.tgenabled).toBe('D');
      const r = await attempt(tx, () =>
        tx.query(`INSERT INTO audit_logs (action, entity_type, entity_id) VALUES ('lead_closed', 'lead', gen_random_uuid())`),
      );
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('trg_agreement_rules (D10)', () => {
    const agreement = (filledBy: string | null, offerId: string | null = null) =>
      id(
        tx,
        `INSERT INTO agreements (listing_id, filled_by_id, offer_id, updated_at) VALUES ($1, $2, $3, now()) RETURNING id`,
        [fx.listingA, filledBy, offerId],
      );

    it('filled_by_id: NULL -> X allowed, same value allowed, X -> Y / X -> NULL rejected', async () => {
      expect(
        await attempt(tx, async () => {
          const a = await agreement(null);
          await tx.query(`UPDATE agreements SET filled_by_id = $2 WHERE id = $1`, [a, rep]);
          await tx.query(`UPDATE agreements SET filled_by_id = $2, other_terms = 'x' WHERE id = $1`, [a, rep]);
        }),
      ).toEqual({ ok: true });

      for (const to of [rep2, null]) {
        const r = await attempt(tx, async () => {
          const a = await agreement(rep);
          await tx.query(`UPDATE agreements SET filled_by_id = $2 WHERE id = $1`, [a, to]);
        });
        expect(r, `-> ${to}`).toEqual({ ok: false, error: 'agreement_frozen_field' });
      }
    });

    it('offer_id: NULL -> X allowed, X -> Y rejected', async () => {
      expect(
        await attempt(tx, async () => {
          const a = await agreement(rep);
          await tx.query(`UPDATE agreements SET offer_id = $2 WHERE id = $1`, [a, await offer()]);
        }),
      ).toEqual({ ok: true });

      const r = await attempt(tx, async () => {
        const a = await agreement(rep, await offer());
        const other = await id(
          tx,
          `INSERT INTO offers (listing_id, tenant_id, occupant_count, move_in_date, initial_amount, current_amount)
           VALUES ($1, $2, 1, current_date, 10000, 10000) RETURNING id`,
          [fx.listingB, fx.other],
        );
        await tx.query(`UPDATE agreements SET offer_id = $2 WHERE id = $1`, [a, other]);
      });
      expect(r).toEqual({ ok: false, error: 'agreement_frozen_field' });
    });

    it("filled_by_id still follows fk_agreement_filled_by when the filler's profile is deleted", async () => {
      const r = await attempt(tx, async () => {
        const gone = await id(tx, `INSERT INTO profiles (id, full_name) VALUES (gen_random_uuid(), 'T Gone') RETURNING id`);
        const a = await agreement(gone);
        await tx.query(`DELETE FROM profiles WHERE id = $1`, [gone]);
        expect((await one(tx, `SELECT filled_by_id FROM agreements WHERE id = $1`, [a])).filled_by_id).toBeNull();
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // -------------------------------------------------------------------------
  describe('trg_customer_merged_readonly / trg_customer_blocked', () => {
    const mergedCustomer = () =>
      id(tx, `INSERT INTO customers (full_name, status, merged_into_id) VALUES ('T Merged', 'inactive', $1) RETURNING id`, [
        fx.customer,
      ]);
    const blockedCustomer = () =>
      id(tx, `INSERT INTO customers (full_name, status, blocked_reason) VALUES ('T Blocked', 'blocked', 'abuse') RETURNING id`);

    it('no new requirement, inquiry or offer on a merged customer', async () => {
      const writes: Array<[string, (c: string) => Promise<unknown>]> = [
        ['requirement', (c) => requirement(c)],
        ['inquiry', (c) => tx.query(`INSERT INTO inquiries (channel, customer_id) VALUES ('phone_call', $1)`, [c])],
        ['offer', (c) => offer(c)],
        [
          'offer re-pointed by UPDATE',
          async (c) => tx.query(`UPDATE offers SET customer_id = $2 WHERE id = $1`, [await offer(null), c]),
        ],
      ];
      for (const [label, write] of writes) {
        const r = await attempt(tx, async () => write(await mergedCustomer()));
        expect(r, label).toEqual({ ok: false, error: 'customer_merged' });
      }
    });

    it('blocked: self-serve creation rejected; staff creation and self-serve inquiries allowed', async () => {
      for (const [label, write] of [
        ['requirement', (c: string) => requirement(c)],
        ['offer', (c: string) => offer(c)],
      ] as const) {
        const selfServe = await attempt(tx, async () => {
          await tx.query(`SELECT set_config('gezalink.actor_kind', 'customer', true)`);
          await write(await blockedCustomer());
        });
        expect(selfServe, label).toEqual({ ok: false, error: 'customer_blocked' });

        const staff = await attempt(tx, async () => write(await blockedCustomer()));
        expect(staff, `${label} by staff`).toEqual({ ok: true });
      }

      const inquiry = await attempt(tx, async () => {
        await tx.query(`SELECT set_config('gezalink.actor_kind', 'customer', true)`);
        await tx.query(`INSERT INTO inquiries (channel, customer_id) VALUES ('phone_call', $1)`, [await blockedCustomer()]);
      });
      expect(inquiry).toEqual({ ok: true });
    });

    it('an active customer is unaffected, self-serve or not', async () => {
      const r = await attempt(tx, async () => {
        await tx.query(`SELECT set_config('gezalink.actor_kind', 'customer', true)`);
        await requirement();
        await offer();
        await tx.query(`INSERT INTO inquiries (channel, customer_id) VALUES ('phone_call', $1)`, [fx.customer]);
      });
      expect(r).toEqual({ ok: true });
    });
  });
});
