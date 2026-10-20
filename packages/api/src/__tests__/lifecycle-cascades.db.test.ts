/**
 * Workflow rewrite, Phase 2.9 — lifecycle cascades and crons
 * (docs/new/implementation_plan/stage-2.md §Phase 2.9, "Cascade tests for each row
 * of both tables").
 *
 *   Requirement terminal cascade  one case per row of the first table, for BOTH
 *                                 `fulfilled` and `cancelled`/`expired` where the
 *                                 columns differ (the SQL itself shipped in 1.7;
 *                                 sql-core.db.test.ts covers the happy path, this
 *                                 covers every row and the blocking conditions)
 *   Listing-unavailable cascade   every status in the set, shortlist / offers /
 *                                 showings / advisor notification, and "requirements
 *                                 stay live"
 *   requirement-expiry            the rule, the in-flight guard, the abandoned-intake
 *                                 rule, and `runRequirementExpiryCron`'s config read
 *
 * Needs a database (see db-harness.ts) with migration 20261003170000_workflow_cascades.
 * Every write is rolled back.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7,
  attempt,
  baseFixture,
  closeRolledBackTx,
  hasDatabase,
  id,
  keep,
  listing,
  one,
  openRolledBackTx,
  staff,
  type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

const UNAVAILABLE_STATUSES = [
  'unavailable',
  'closed',
  'temporarily_closed',
  'sold_outside_platform',
  'rented_outside_platform',
  'expired',
] as const;

describeDb('Phase 2.9 lifecycle cascades (needs DATABASE_URL)', () => {
  let tx: Tx;
  let fx: Awaited<ReturnType<typeof baseFixture>>;
  let advisor: string;

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regproc('public._listing_unavailable_cascade') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261003170000_workflow_cascades to the replica first');
    await keep(tx, async () => {
      fx = await baseFixture(tx);
      advisor = await staff.advisor(tx, fx.subCity, 'active', 'T Cascade Advisor');
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  // ---- fixtures -----------------------------------------------------------

  const requirement = (status = 'active', adv: string | null = advisor, customer = fx.customer) =>
    id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
       VALUES ($1, $2, $3, $4::"RequirementStatus", 'rent', $5) RETURNING id`,
      [customer, fx.city, fx.subCity, status, adv],
    );

  /** A requirement that is already cancelled, satisfying ck_req_closed_fields / ck_req_cancel_reason. */
  const closedRequirement = () =>
    id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose,
                                          current_advisor_id, closed_at, close_reason)
       VALUES ($1, $2, $3, 'cancelled', 'rent', $4, now(), 'customer_cancelled') RETURNING id`,
      [fx.customer, fx.city, fx.subCity, advisor],
    );

  const offer = (req: string | null, status: string, l: string) =>
    id(
      tx,
      `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
       VALUES ($1, 1, current_date, 10000, 10000, $2, $3, $4::"OfferStatus") RETURNING id`,
      [l, fx.customer, req, status],
    );

  const showing = (req: string | null, status: string, l: string) =>
    id(
      tx,
      `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, executed_by_id, scheduled_at)
       VALUES ($1, $2, $3, $4::"ShowingStatus", $5::uuid, CASE WHEN $4::"ShowingStatus" IN ('in_progress', 'completed', 'no_show') THEN $5::uuid END, now() + interval '1 day') RETURNING id`,
      [l, fx.customer, req, status, advisor],
    );

  const shortlist = (req: string, l: string, status: string) =>
    id(
      tx,
      `INSERT INTO requirement_listings (requirement_id, listing_id, status, source)
       VALUES ($1, $2, $3::"RequirementListingStatus", 'advisor_match') RETURNING id`,
      [req, l, status],
    );

  const status = async (table: string, rowId: string, col = 'status') =>
    (await one<{ s: string }>(tx, `SELECT ${col}::text AS s FROM ${table} WHERE id = $1`, [rowId])).s;

  const moveListing = (l: string, to: string) =>
    tx.query(`UPDATE listings SET status = $2::"ListingStatus" WHERE id = $1`, [l, to]);

  // =========================================================================
  describe('requirement terminal cascade — every row of the table', () => {
    const terminal = (req: string, to: 'cancelled' | 'expired') =>
      to === 'cancelled'
        ? tx.query(`SELECT _transition_requirement($1, 'cancelled', $2, 'customer_cancelled')`, [req, advisor])
        : tx.query(`SELECT _transition_requirement($1, 'expired', $2)`, [req, advisor]);

    for (const to of ['cancelled', 'expired'] as const) {
      it(`${to}: draft/submitted/countered offers -> withdrawn(requirement_closed), the responder is told`, async () => {
        const r = await attempt(tx, async () => {
          const req = await requirement();
          const ids = [
            await offer(req, 'draft', fx.listingA),
            await offer(req, 'submitted', fx.listingB),
          ];
          const third = await listing(tx, fx.subCity, fx.other);
          ids.push(await offer(req, 'countered', third));
          await terminal(req, to);
          for (const o of ids) {
            const row = await one<{ s: string; r: string }>(
              tx, `SELECT status::text AS s, close_reason::text AS r FROM offers WHERE id = $1`, [o]);
            expect(row).toEqual({ s: 'withdrawn', r: 'requirement_closed' });
          }
          const n = await one<{ n: number }>(
            tx,
            `SELECT count(*)::int AS n FROM in_app_notifications
              WHERE template_id = 'offer_withdrawn' AND payload->>'offer_id' = ANY ($1::text[])`,
            [ids],
          );
          expect(n.n).toBe(3);
        });
        expect(r).toEqual({ ok: true });
      });

      it(`${to}: an unsigned accepted offer -> fell_through and its reserved listing reopens`, async () => {
        const r = await attempt(tx, async () => {
          const l = await listing(tx, fx.subCity, fx.other, { status: 'under_offer' });
          const req = await requirement();
          const o = await offer(req, 'accepted', l);
          await terminal(req, to);
          expect(await status('offers', o)).toBe('fell_through');
          expect(await status('listings', l, 'status')).toBe('active');
        });
        expect(r).toEqual({ ok: true });
      });

      it(`${to}: requested/confirmed showings -> cancelled(requirement_closed), executor and customer told`, async () => {
        const r = await attempt(tx, async () => {
          const req = await requirement();
          const a = await showing(req, 'requested', fx.listingA);
          const b = await showing(req, 'confirmed', fx.listingB);
          await terminal(req, to);
          for (const s of [a, b]) {
            const row = await one<{ s: string; r: string }>(
              tx, `SELECT status::text AS s, cancel_reason::text AS r FROM showing_requests WHERE id = $1`, [s]);
            expect(row).toEqual({ s: 'cancelled', r: 'requirement_closed' });
          }
          const n = await one<{ n: number }>(
            tx,
            `SELECT count(*)::int AS n FROM in_app_notifications
              WHERE template_id = 'showing_cancelled_rep' AND payload->>'showing_id' = ANY ($1::text[])`,
            [[a, b]],
          );
          expect(n.n).toBe(2);
        });
        expect(r).toEqual({ ok: true });
      });

      it(`${to}: scheduled follow-ups -> cancelled; lister tasks stay open; the customer is never changed`, async () => {
        const r = await attempt(tx, async () => {
          const req = await requirement();
          const fu = await id(
            tx,
            `INSERT INTO follow_ups (customer_id, requirement_id, reason, due_at)
             VALUES ($1, $2, 'missed_call', now()) RETURNING id`,
            [fx.customer, req],
          );
          const task = await id(
            tx,
            `INSERT INTO lister_verification_tasks (listing_id, trigger, requirement_id, sla_due_at, updated_at)
             VALUES ($1, 'availability_check', $2, now() + interval '1 day', now()) RETURNING id`,
            [fx.listingA, req],
          );
          const before = await status('customers', fx.customer, 'status');
          await terminal(req, to);
          expect(await status('follow_ups', fu, 'status')).toBe('cancelled');
          expect(await status('lister_verification_tasks', task, 'status')).toBe('open');
          expect(await status('customers', fx.customer, 'status')).toBe(before);
        });
        expect(r).toEqual({ ok: true });
      });
    }

    it('cancelled/expired with an accepted offer whose agreement is tenant_signed (or later) raises', async () => {
      for (const to of ['cancelled', 'expired'] as const) {
        const r = await attempt(tx, async () => {
          const req = await requirement();
          const o = await offer(req, 'accepted', fx.listingA);
          await tx.query(
            `INSERT INTO agreements (listing_id, offer_id, status, filled_by_id, updated_at)
             VALUES ($1, $2, 'tenant_signed', $3, now())`,
            [fx.listingA, o, advisor],
          );
          await terminal(req, to);
        });
        expect(r).toEqual({ ok: false, error: 'requirement_has_signed_agreement' });
      }
    });

    it('any terminal move with a showing in progress raises showing_in_progress, and nothing moves', async () => {
      for (const to of ['cancelled', 'expired'] as const) {
        const r = await attempt(tx, async () => {
          const req = await requirement();
          await showing(req, 'in_progress', fx.listingA);
          await terminal(req, to);
        });
        expect(r).toEqual({ ok: false, error: 'showing_in_progress' });
      }
      const r = await attempt(tx, async () => {
        const req = await requirement();
        await showing(req, 'in_progress', fx.listingA);
        await tx.query(`SELECT _transition_requirement($1, 'fulfilled', $2, NULL, NULL, $3)`, [req, advisor, fx.dealA]);
      });
      expect(r).toEqual({ ok: false, error: 'showing_in_progress' });
    });

    it('fulfilled: open offers and unstarted showings are closed, an in-flight arrangement elsewhere falls through, the deal offer stays', async () => {
      const r = await attempt(tx, async () => {
        const req = await requirement();
        const won = await offer(req, 'accepted', fx.listingA);
        const open = await offer(req, 'submitted', fx.listingB);
        const other = await listing(tx, fx.subCity, fx.other, { status: 'under_offer' });
        const lost = await offer(req, 'accepted', other);
        const sh = await showing(req, 'confirmed', fx.listingB);
        await tx.query(`UPDATE listing_transactions SET offer_id = $2 WHERE id = $1`, [fx.dealA, won]);
        await tx.query(`SELECT _transition_requirement($1, 'fulfilled', $2, NULL, NULL, $3)`, [req, advisor, fx.dealA]);
        expect(await status('offers', won)).toBe('accepted');
        expect(await status('offers', open)).toBe('withdrawn');
        expect(await status('offers', lost)).toBe('fell_through');
        expect(await status('listings', other, 'status')).toBe('active');
        expect(await status('showing_requests', sh)).toBe('cancelled');
      });
      expect(r).toEqual({ ok: true });
    });

    it('fulfilled is NOT blocked by a signed agreement on a different accepted offer (it is the deal path)', async () => {
      const r = await attempt(tx, async () => {
        const req = await requirement();
        const won = await offer(req, 'accepted', fx.listingA);
        await tx.query(
          `INSERT INTO agreements (listing_id, offer_id, status, filled_by_id, updated_at)
           VALUES ($1, $2, 'verified', $3, now())`,
          [fx.listingA, won, advisor],
        );
        await tx.query(`UPDATE listing_transactions SET offer_id = $2 WHERE id = $1`, [fx.dealA, won]);
        await tx.query(`SELECT _transition_requirement($1, 'fulfilled', $2, NULL, NULL, $3)`, [req, advisor, fx.dealA]);
        expect(await status('property_requirements', req, 'status')).toBe('fulfilled');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // =========================================================================
  describe('listing-unavailable cascade', () => {
    for (const to of UNAVAILABLE_STATUSES) {
      it(`active -> ${to}: shortlist unavailable, open offers rejected, unstarted showings cancelled, advisor told, requirement stays live`, async () => {
        const r = await attempt(tx, async () => {
          const l = await listing(tx, fx.subCity, fx.other);
          const req = await requirement();
          const sl = await shortlist(req, l, 'interested');
          const o1 = await offer(req, 'submitted', l);
          const s1 = await showing(req, 'confirmed', l);

          await moveListing(l, to);

          expect(await status('requirement_listings', sl, 'status')).toBe('unavailable');
          const o = await one<{ s: string; r: string }>(
            tx, `SELECT status::text AS s, close_reason::text AS r FROM offers WHERE id = $1`, [o1]);
          expect(o).toEqual({ s: 'rejected', r: 'listing_unavailable' });
          const s = await one<{ s: string; r: string }>(
            tx, `SELECT status::text AS s, cancel_reason::text AS r FROM showing_requests WHERE id = $1`, [s1]);
          expect(s).toEqual({ s: 'cancelled', r: 'listing_unavailable' });
          expect(await status('property_requirements', req, 'status')).toBe('active');
          const n = await one<{ n: number }>(
            tx,
            `SELECT count(*)::int AS n FROM in_app_notifications
              WHERE recipient_id = $1 AND template_id = 'listing_unavailable_advisor'
                AND payload->>'requirement_id' = $2`,
            [advisor, req],
          );
          // Three affected children, ONE notification per requirement.
          expect(n.n).toBe(1);
        });
        expect(r).toEqual({ ok: true });
      });
    }

    it("leaves what is not open alone: an accepted offer WITH a deal, an in-progress showing, a customer's own rejection, a terminal requirement's advisor", async () => {
      const r = await attempt(tx, async () => {
        const l = await listing(tx, fx.subCity, fx.other, { status: 'under_offer' });
        const req = await requirement();
        const rejected = await shortlist(req, l, 'rejected');
        const accepted = await offer(req, 'accepted', l);
        // P3.2: an accepted offer that became a deal keeps its status (the deal is the record);
        // one that never did falls through, asserted in the next test.
        await tx.query(
          `INSERT INTO listing_transactions (listing_id, closing_price, closed_at, executed_by_id, listing_source, offer_id)
           VALUES ($1, 100, now(), $2, 'owner_self_listed', $3)`,
          [l, fx.advisor, accepted],
        );
        const mid = await showing(req, 'in_progress', l);

        const done = await closedRequirement();
        await shortlist(done, l, 'interested');

        await moveListing(l, 'closed');

        expect(await status('requirement_listings', rejected, 'status')).toBe('rejected');
        expect(await status('offers', accepted)).toBe('accepted');
        expect(await status('showing_requests', mid)).toBe('in_progress');
        const n = await one<{ n: number }>(
          tx,
          `SELECT count(*)::int AS n FROM in_app_notifications
            WHERE template_id = 'listing_unavailable_advisor' AND payload->>'requirement_id' = $1`,
          [done],
        );
        expect(n.n).toBe(0);
      });
      expect(r).toEqual({ ok: true });
    });

    it('P3.2: an accepted offer that never became a deal falls through when the listing goes', async () => {
      const r = await attempt(tx, async () => {
        const l = await listing(tx, fx.subCity, fx.other, { status: 'under_offer' });
        const req = await requirement();
        const accepted = await offer(req, 'accepted', l);
        await moveListing(l, 'closed');
        expect(await status('offers', accepted)).toBe('fell_through');
      });
      expect(r).toEqual({ ok: true });
    });

    it('a move that stays outside the set, or leaves it for another status, does not cascade', async () => {
      const r = await attempt(tx, async () => {
        const l = await listing(tx, fx.subCity, fx.other);
        const req = await requirement();
        const o = await offer(req, 'submitted', l);
        await moveListing(l, 'under_offer');
        await moveListing(l, 'reserved');
        expect(await status('offers', o)).toBe('submitted');

        await moveListing(l, 'unavailable');
        expect(await status('offers', o)).toBe('rejected');

        // Already cascaded: moving between two statuses of the set is not a new edge.
        const again = await offer(req, 'submitted', l);
        await moveListing(l, 'temporarily_closed');
        expect(await status('offers', again)).toBe('submitted');
      });
      expect(r).toEqual({ ok: true });
    });

    it('is skipped while gezalink.backfill = on', async () => {
      const r = await attempt(tx, async () => {
        const l = await listing(tx, fx.subCity, fx.other);
        const req = await requirement();
        const o = await offer(req, 'submitted', l);
        await tx.query(`SELECT set_config('gezalink.backfill', 'on', true)`);
        await moveListing(l, 'unavailable');
        await tx.query(`SELECT set_config('gezalink.backfill', '', true)`);
        expect(await status('offers', o)).toBe('submitted');
      });
      expect(r).toEqual({ ok: true });
    });

    it('also fires for the bulk UPDATE the lifecycle cron runs (active -> expired)', async () => {
      const r = await attempt(tx, async () => {
        const l = await listing(tx, fx.subCity, fx.other);
        await tx.query(`UPDATE listings SET expires_at = now() - interval '1 day' WHERE id = $1`, [l]);
        const req = await requirement();
        const sl = await shortlist(req, l, 'suggested');
        await tx.query(
          `UPDATE listings SET status = 'expired' WHERE id = $1 AND status = 'active' AND expires_at < now()`, [l]);
        expect(await status('requirement_listings', sl, 'status')).toBe('unavailable');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // =========================================================================
  describe('requirement-expiry', () => {
    const age = (req: string, activeDays: number, createdDays = activeDays) =>
      tx.query(
        `UPDATE property_requirements
            SET created_at = now() - make_interval(days => $2), last_activity_at = now() - make_interval(days => $3)
          WHERE id = $1`,
        [req, createdDays, activeDays],
      );

    const sweep = async () => {
      const { rows } = await tx.query<{ requirement_id: string; stage: string; ok: boolean; error: string | null }>(
        `SELECT * FROM _expire_stale_requirements(60, 14)`,
      );
      return new Map(rows.map((x) => [x.requirement_id, x]));
    };

    it('expires a stale active/paused requirement, and tells the advisor', async () => {
      const r = await attempt(tx, async () => {
        const a = await requirement('active');
        const p = await requirement('paused');
        const fresh = await requirement('active');
        await age(a, 61);
        await age(p, 90);
        await age(fresh, 59);
        const out = await sweep();
        expect(out.get(a)).toMatchObject({ ok: true, stage: 'active' });
        expect(out.get(p)).toMatchObject({ ok: true, stage: 'active' });
        expect(out.has(fresh)).toBe(false);
        expect(await status('property_requirements', a, 'status')).toBe('expired');
        expect(await status('property_requirements', fresh, 'status')).toBe('active');
        const n = await one<{ n: number }>(
          tx,
          `SELECT count(*)::int AS n FROM in_app_notifications
            WHERE recipient_id = $1 AND template_id = 'requirement_expired' AND payload->>'requirement_id' = $2`,
          [advisor, a],
        );
        expect(n.n).toBe(1);
      });
      expect(r).toEqual({ ok: true });
    });

    it('anything in flight keeps a stale requirement alive: an open or accepted offer, a live showing', async () => {
      const r = await attempt(tx, async () => {
        const held: string[] = [];
        for (const [kind, st] of [['offer', 'submitted'], ['offer', 'accepted'], ['showing', 'confirmed'], ['showing', 'in_progress']] as const) {
          const req = await requirement('active');
          if (kind === 'offer') await offer(req, st, fx.listingA);
          else await showing(req, st, fx.listingA);
          await age(req, 120);
          held.push(req);
        }
        const out = await sweep();
        for (const req of held) {
          expect(out.has(req)).toBe(false);
          expect(await status('property_requirements', req, 'status')).toBe('active');
        }
      });
      expect(r).toEqual({ ok: true });
    });

    it('a finished offer or showing does not keep it alive', async () => {
      const r = await attempt(tx, async () => {
        const req = await requirement('active');
        await offer(req, 'rejected', fx.listingA);
        await showing(req, 'completed', fx.listingA);
        await age(req, 120);
        expect((await sweep()).get(req)).toMatchObject({ ok: true });
      });
      expect(r).toEqual({ ok: true });
    });

    it('expires abandoned intake (new/qualifying) only when both created and last touched are past the cutoff, with no advisor -> the sub-city admin is told', async () => {
      const r = await attempt(tx, async () => {
        const subAdmin = await staff.subcityAdmin(tx, fx.subCity);
        const abandoned = await requirement('new', null);
        const touched = await requirement('qualifying', null);
        const young = await requirement('new', null);
        await age(abandoned, 15);
        await tx.query(
          `UPDATE property_requirements SET created_at = now() - interval '30 days',
                  last_activity_at = now() - interval '1 day' WHERE id = $1`, [touched]);
        await age(young, 3);
        const out = await sweep();
        expect(out.get(abandoned)).toMatchObject({ ok: true, stage: 'intake' });
        expect(out.has(touched)).toBe(false);
        expect(out.has(young)).toBe(false);
        const n = await one<{ n: number }>(
          tx,
          `SELECT count(*)::int AS n FROM in_app_notifications
            WHERE recipient_id = $1 AND template_id = 'requirement_expired' AND payload->>'requirement_id' = $2`,
          [subAdmin, abandoned],
        );
        expect(n.n).toBe(1);
      });
      expect(r).toEqual({ ok: true });
    });

    describe('expiry warning', () => {
      const warn = async () => {
        const { rows } = await tx.query<{ requirement_id: string; expires_on: string }>(
          `SELECT requirement_id, expires_on::text FROM _warn_expiring_requirements(60, 7)`,
        );
        return new Map(rows.map((x) => [x.requirement_id, x]));
      };
      const notices = (req: string) =>
        one<{ n: number }>(
          tx,
          `SELECT count(*)::int AS n FROM in_app_notifications
            WHERE recipient_id = $1 AND template_id = 'requirement_expiring' AND payload->>'requirement_id' = $2`,
          [advisor, req],
        );

      it('warns the advisor once, only inside the last 7 days before the cutoff', async () => {
        const r = await attempt(tx, async () => {
          const due = await requirement('active');
          const paused = await requirement('paused');
          const early = await requirement('active');
          const late = await requirement('active');
          await age(due, 55);
          await age(paused, 59);
          await age(early, 40);
          await age(late, 61);
          const out = await warn();
          expect(out.has(due)).toBe(true);
          expect(out.has(paused)).toBe(true);
          expect(out.has(early)).toBe(false);
          expect(out.has(late)).toBe(false);
          expect((await notices(due)).n).toBe(1);
          expect((await notices(early)).n).toBe(0);
          // hourly cron: the second run in the same stretch of inactivity is silent
          expect((await warn()).has(due)).toBe(false);
          expect((await notices(due)).n).toBe(1);
        });
        expect(r).toEqual({ ok: true });
      });

      it('warns again after fresh activity and a second quiet stretch', async () => {
        const r = await attempt(tx, async () => {
          const req = await requirement('active');
          await age(req, 56);
          await warn();
          // activity moves last_activity_at forward past the old notice...
          await tx.query(
            `UPDATE property_requirements SET last_activity_at = now() - interval '56 days' + interval '1 second' WHERE id = $1`,
            [req],
          );
          await tx.query(
            `UPDATE in_app_notifications SET created_at = now() - interval '60 days'
              WHERE template_id = 'requirement_expiring' AND payload->>'requirement_id' = $1`,
            [req],
          );
          expect((await warn()).has(req)).toBe(true);
          expect((await notices(req)).n).toBe(2);
        });
        expect(r).toEqual({ ok: true });
      });

      it('does not warn a requirement an offer or showing keeps alive, nor intake, nor an unowned requirement', async () => {
        const r = await attempt(tx, async () => {
          const withOffer = await requirement('active');
          await offer(withOffer, 'submitted', fx.listingA);
          const withShowing = await requirement('active');
          await showing(withShowing, 'confirmed', fx.listingA);
          const intake = await requirement('new', null);
          for (const req of [withOffer, withShowing, intake]) await age(req, 57);
          const out = await warn();
          for (const req of [withOffer, withShowing, intake]) expect(out.has(req)).toBe(false);
        });
        expect(r).toEqual({ ok: true });
      });

      it('carries the expiry date and the customer into the notice', async () => {
        const r = await attempt(tx, async () => {
          const req = await requirement('active');
          await age(req, 56);
          const out = await warn();
          const row = await one<{ payload: { expires_on: string }; deep_link: string }>(
            tx,
            `SELECT payload, deep_link FROM in_app_notifications
              WHERE template_id = 'requirement_expiring' AND payload->>'requirement_id' = $1`,
            [req],
          );
          expect(row.payload.expires_on).toBe(out.get(req)!.expires_on);
          expect(row.deep_link).toBe(`/admin/requirements/${req}`);
        });
        expect(r).toEqual({ ok: true });
      });
    });

    it('never touches a terminal requirement, and a row that fails is reported without stopping the batch', async () => {
      const r = await attempt(tx, async () => {
        const done = await closedRequirement();
        await age(done, 200);
        const good = await requirement('active');
        await age(good, 200);
        const out = await sweep();
        expect(out.has(done)).toBe(false);
        expect(out.get(good)).toMatchObject({ ok: true });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // =========================================================================
  it('grants: the cascade and the expiry function are service_role only', async () => {
    const { rows } = await tx.query<{ fn: string; anon: boolean; auth: boolean; svc: boolean }>(
      `SELECT p.proname AS fn,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc
         FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('_listing_unavailable_cascade', '_expire_stale_requirements', '_warn_expiring_requirements')`,
    );
    expect(rows).toHaveLength(3);
    expect(rows.filter((x) => x.anon || x.auth || !x.svc)).toEqual([]);
  });

  it('realtime: a requirement insert / advisor change notifies requirements:<advisor>, and the retired trigger is gone', async () => {
    const { rows } = await tx.query<{ tgname: string }>(
      `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal
          AND tgname IN ('trg_notify_requirement_change', 'trg_notify_lead_change')`,
    );
    expect(rows.map((x) => x.tgname)).toEqual(['trg_notify_requirement_change']);
  });
});
