/**
 * Workflow rewrite, Phase 1.6 — the transition guards
 * (docs/new/implementation_plan/stage-1.md §Phase 1.6).
 *
 * The claim under test: "no module mutates status directly" is a database fact.
 * A status change on property_requirements / offers.status_v2 /
 * showing_requests.status_v2 / customers succeeds only when
 *   (1) (OLD, NEW) is an edge of that entity's transition table, AND
 *   (2) gezalink.transition names the entity — which only the sanctioned
 *       `_transition_*` functions set (Phase 1.7).
 *
 * The matrix below is EXHAUSTIVE: every ordered pair of the entity's enum labels,
 * read from pg_enum (so a label added later is covered without editing this file),
 * is attempted through the sanctioned path. It must succeed exactly for the edges
 * of stage-1.md's tables, hard-coded here as the spec, and raise
 * `illegal_transition` for every other pair.
 *
 * Phase 1.7 has not landed, so "through `_transition_*`" is `sanctioned()` from the
 * harness: set the variable, UPDATE, reset — the same three steps the functions
 * will perform. When 1.7 lands, sql-core.db.test.ts drives the real functions.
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
  openRolledBackTx,
  sanctioned,
  type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

// stage-1.md §1.6 (with Phase 2.9's two intake-abandon edges).
const SPEC: Record<Entity, Record<string, string[]>> = {
  requirement: {
    // `expired` from new/qualifying: abandoned intake, added by Phase 2.9.
    new: ['qualifying', 'active', 'cancelled', 'expired'],
    qualifying: ['active', 'cancelled', 'expired'],
    active: ['paused', 'fulfilled', 'cancelled', 'expired'],
    paused: ['active', 'fulfilled', 'cancelled', 'expired'],
  },
  offer: {
    draft: ['submitted', 'withdrawn'],
    submitted: ['countered', 'accepted', 'rejected', 'withdrawn', 'expired'],
    countered: ['submitted', 'accepted', 'rejected', 'withdrawn', 'expired'],
    accepted: ['fell_through'],
  },
  showing: {
    requested: ['confirmed', 'cancelled'],
    confirmed: ['in_progress', 'cancelled'],
    in_progress: ['completed', 'no_show', 'cancelled'],
  },
  customer: {
    active: ['inactive', 'blocked'],
    inactive: ['active', 'blocked'],
    blocked: ['active', 'inactive'],
  },
};

type Entity = 'requirement' | 'offer' | 'showing' | 'customer';

const ENUM_OF: Record<Entity, string> = {
  requirement: 'RequirementStatus',
  offer: 'OfferStatusV2',
  showing: 'ShowingStatusV2',
  customer: 'CustomerStatus',
};

const REQ_TERMINAL = ['fulfilled', 'cancelled', 'expired'];

const allowed = (e: Entity, from: string, to: string) => (SPEC[e][from] ?? []).includes(to);

describeDb('Phase 1.6 transition guards (needs DATABASE_URL)', () => {
  let tx: Tx;
  let fx: Awaited<ReturnType<typeof baseFixture>>;
  const labels = {} as Record<Entity, string[]>;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      fx = await baseFixture(tx);
    });
    for (const e of Object.keys(ENUM_OF) as Entity[]) {
      const { rows } = await tx.query<{ l: string }>(
        `SELECT e.enumlabel AS l FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = $1 ORDER BY e.enumsortorder`,
        [ENUM_OF[e]],
      );
      labels[e] = rows.map((r) => r.l);
    }
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  // ---- row builders: a row of the entity in `status`, satisfying every CHECK ----

  const insertRow: Record<Entity, (status: string) => Promise<string>> = {
    requirement: (status) =>
      id(
        tx,
        `INSERT INTO property_requirements
           (customer_id, city_id, status, purpose, current_advisor_id, closed_at, close_reason, fulfilled_deal_id)
         VALUES ($1, $2, $3::"RequirementStatus", 'rent', $4,
                 CASE WHEN $5::boolean THEN now() END, $6::"RequirementCloseReason", $7::uuid)
         RETURNING id`,
        [
          fx.customer,
          fx.city,
          status,
          fx.advisor,
          REQ_TERMINAL.includes(status),
          status === 'cancelled' ? 'customer_cancelled' : null,
          status === 'fulfilled' ? fx.dealA : null,
        ],
      ),
    offer: (status) =>
      id(
        tx,
        `INSERT INTO offers (listing_id, tenant_id, occupant_count, move_in_date, initial_amount, current_amount,
                             customer_id, status_v2)
         VALUES ($1, $2, 1, current_date, 10000, 10000, $3, $4::"OfferStatusV2") RETURNING id`,
        [fx.listingA, fx.other, fx.customer, status],
      ),
    showing: (status) =>
      id(
        tx,
        `INSERT INTO showing_requests (listing_id, client_id, status_v2)
         VALUES ($1, $2, $3::"ShowingStatusV2") RETURNING id`,
        [fx.listingA, fx.other, status],
      ),
    customer: (status) =>
      id(
        tx,
        `INSERT INTO customers (full_name, status, blocked_reason)
         VALUES ('T', $1::"CustomerStatus", $2) RETURNING id`,
        [status, status === 'blocked' ? 'test' : null],
      ),
  };

  // ---- the UPDATE a sanctioned transition performs, with the target's required fields ----

  const updateTo: Record<Entity, (rowId: string, to: string) => Promise<unknown>> = {
    requirement: (rowId, to) =>
      tx.query(
        `UPDATE property_requirements
            SET status = $2::"RequirementStatus",
                closed_at = CASE WHEN $3::boolean THEN now() END,
                close_reason = coalesce($4::"RequirementCloseReason", close_reason),
                fulfilled_deal_id = coalesce($5::uuid, fulfilled_deal_id)
          WHERE id = $1`,
        [
          rowId,
          to,
          REQ_TERMINAL.includes(to),
          to === 'cancelled' ? 'customer_cancelled' : null,
          to === 'fulfilled' ? fx.dealB : null,
        ],
      ),
    offer: (rowId, to) =>
      tx.query(`UPDATE offers SET status_v2 = $2::"OfferStatusV2" WHERE id = $1`, [rowId, to]),
    showing: (rowId, to) =>
      tx.query(`UPDATE showing_requests SET status_v2 = $2::"ShowingStatusV2" WHERE id = $1`, [rowId, to]),
    customer: (rowId, to) =>
      tx.query(
        `UPDATE customers SET status = $2::"CustomerStatus",
                blocked_reason = CASE WHEN $2::text = 'blocked' THEN 'test' ELSE blocked_reason END
          WHERE id = $1`,
        [rowId, to],
      ),
  };

  it('seeds workflow_transitions with exactly stage-1.md\'s edges', async () => {
    const { rows } = await tx.query<{ entity: Entity; from_status: string; to_status: string }>(
      `SELECT entity, from_status, to_status FROM workflow_transitions`,
    );
    const actual = rows.map((r) => `${r.entity}:${r.from_status}->${r.to_status}`).sort();
    const expected = (Object.keys(SPEC) as Entity[])
      .flatMap((e) => Object.entries(SPEC[e]).flatMap(([f, tos]) => tos.map((t) => `${e}:${f}->${t}`)))
      .sort();
    expect(actual).toEqual(expected);
  });

  for (const entity of Object.keys(SPEC) as Entity[]) {
    it(`${entity}: every ordered pair of states is allowed iff it is a spec edge`, async () => {
      const mismatches: string[] = [];
      let edges = 0;
      for (const from of labels[entity]) {
        for (const to of labels[entity]) {
          if (from === to) continue;
          const r = await attempt(tx, async () => {
            const rowId = await insertRow[entity](from);
            await sanctioned(tx, entity, () => updateTo[entity](rowId, to));
          });
          const want = allowed(entity, from, to);
          if (want) edges++;
          if (want && !r.ok) mismatches.push(`${from}->${to} should succeed, got: ${r.error}`);
          if (!want && (r.ok || r.error !== 'illegal_transition')) {
            mismatches.push(`${from}->${to} should raise illegal_transition, got: ${r.ok ? 'success' : r.error}`);
          }
        }
      }
      expect(mismatches).toEqual([]);
      expect(edges).toBeGreaterThan(0);
    });

    it(`${entity}: an allowed edge without the session variable raises illegal_transition`, async () => {
      const [from, tos] = Object.entries(SPEC[entity])[0];
      const r = await attempt(tx, async () => {
        const rowId = await insertRow[entity](from);
        await updateTo[entity](rowId, tos[0]);
      });
      expect(r).toEqual({ ok: false, error: 'illegal_transition' });
    });

    it(`${entity}: the session variable of ANOTHER entity does not license it`, async () => {
      const [from, tos] = Object.entries(SPEC[entity])[0];
      const otherEntity = entity === 'offer' ? 'showing' : 'offer';
      const r = await attempt(tx, async () => {
        const rowId = await insertRow[entity](from);
        await sanctioned(tx, otherEntity, () => updateTo[entity](rowId, tos[0]));
      });
      expect(r).toEqual({ ok: false, error: 'illegal_transition' });
    });
  }

  it('a write that leaves the status unchanged is not a transition', async () => {
    const r = await attempt(tx, async () => {
      const rowId = await insertRow.requirement('cancelled');
      await tx.query(`UPDATE property_requirements SET status = status, notes = 'edited' WHERE id = $1`, [rowId]);
    });
    expect(r).toEqual({ ok: true });
  });

  it('the variable licenses nothing once the sanctioned call has reset it', async () => {
    const r = await attempt(tx, async () => {
      const rowId = await insertRow.requirement('new');
      await sanctioned(tx, 'requirement', () => updateTo.requirement(rowId, 'qualifying'));
      await updateTo.requirement(rowId, 'active');
    });
    expect(r).toEqual({ ok: false, error: 'illegal_transition' });
  });

  describe('expand-phase twins (offers.status_v2, showing_requests.status_v2)', () => {
    for (const entity of ['offer', 'showing'] as const) {
      const table = entity === 'offer' ? 'offers' : 'showing_requests';
      const type = entity === 'offer' ? 'OfferStatusV2' : 'ShowingStatusV2';
      const first = entity === 'offer' ? 'rejected' : 'completed';

      const legacyRow = () =>
        entity === 'offer'
          ? id(
              tx,
              `INSERT INTO offers (listing_id, tenant_id, occupant_count, move_in_date, initial_amount, current_amount)
               VALUES ($1, $2, 1, current_date, 10000, 10000) RETURNING id`,
              [fx.listingA, fx.other],
            )
          : id(tx, `INSERT INTO showing_requests (listing_id, client_id) VALUES ($1, $2) RETURNING id`, [
              fx.listingA,
              fx.other,
            ]);

      it(`${entity}: NULL -> any status is allowed through the sanctioned path (backfill)`, async () => {
        const r = await attempt(tx, async () => {
          const rowId = await legacyRow();
          await sanctioned(tx, entity, () =>
            tx.query(`UPDATE ${table} SET status_v2 = $2::"${type}" WHERE id = $1`, [rowId, first]),
          );
        });
        expect(r).toEqual({ ok: true });
      });

      it(`${entity}: NULL -> status without the variable raises illegal_transition`, async () => {
        const r = await attempt(tx, async () => {
          const rowId = await legacyRow();
          await tx.query(`UPDATE ${table} SET status_v2 = $2::"${type}" WHERE id = $1`, [rowId, first]);
        });
        expect(r).toEqual({ ok: false, error: 'illegal_transition' });
      });

      it(`${entity}: un-setting status_v2 raises illegal_transition even when sanctioned`, async () => {
        const r = await attempt(tx, async () => {
          const rowId = await insertRow[entity](entity === 'offer' ? 'submitted' : 'requested');
          await sanctioned(tx, entity, () => tx.query(`UPDATE ${table} SET status_v2 = NULL WHERE id = $1`, [rowId]));
        });
        expect(r).toEqual({ ok: false, error: 'illegal_transition' });
      });
    }

    it('the LEGACY status columns stay unguarded, so old code keeps working during expand', async () => {
      const r = await attempt(tx, async () => {
        const offer = await id(
          tx,
          `INSERT INTO offers (listing_id, tenant_id, occupant_count, move_in_date, initial_amount, current_amount)
           VALUES ($1, $2, 1, current_date, 10000, 10000) RETURNING id`,
          [fx.listingA, fx.other],
        );
        await tx.query(`UPDATE offers SET status = 'declined' WHERE id = $1`, [offer]);
        const showing = await id(
          tx,
          `INSERT INTO showing_requests (listing_id, client_id) VALUES ($1, $2) RETURNING id`,
          [fx.listingA, fx.other],
        );
        await tx.query(`UPDATE showing_requests SET status = 'cancelled' WHERE id = $1`, [showing]);
      });
      expect(r).toEqual({ ok: true });
    });
  });
});

/**
 * The stage-1.md acceptance line, literally: a raw Prisma write raises. Uses the
 * real `@Gezalink/database` client (service_role, the portal's and apps/api's
 * writer). Fixtures are created inside the same interactive transaction, and the
 * callback always throws, so Prisma rolls everything back whatever happens.
 */
describeDb('Phase 1.6 guards against a raw Prisma writer (needs DATABASE_URL)', () => {
  it("prisma.$executeRaw('UPDATE property_requirements SET status=…') raises illegal_transition", async () => {
    const { prisma } = await import('@Gezalink/database');
    const ROLLBACK = 'rollback-sentinel';
    const outcomes: string[] = [];

    try {
      await prisma.$transaction(async (tx) => {
        const [{ id: city }] = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`;
        const [{ id: customer }] = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO customers (full_name) VALUES ('T') RETURNING id`;
        const [{ id: requirement }] = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO property_requirements (customer_id, city_id) VALUES (${customer}::uuid, ${city}::uuid) RETURNING id`;

        await tx.$executeRawUnsafe('SAVEPOINT raw_update');
        try {
          await tx.$executeRaw`UPDATE property_requirements SET status = 'qualifying' WHERE id = ${requirement}::uuid`;
          outcomes.push('raw: success');
        } catch (e) {
          outcomes.push(`raw: ${(e as Error).message}`);
        }
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT raw_update');

        try {
          await tx.propertyRequirement.update({ where: { id: requirement }, data: { status: 'qualifying' } });
          outcomes.push('model: success');
        } catch (e) {
          outcomes.push(`model: ${(e as Error).message}`);
        }
        throw new Error(ROLLBACK);
      });
    } catch (e) {
      if ((e as Error).message !== ROLLBACK && outcomes.length < 2) throw e;
    } finally {
      await prisma.$disconnect();
    }

    expect(outcomes).toHaveLength(2);
    expect(outcomes[0]).toMatch(/^raw: .*illegal_transition/s);
    expect(outcomes[1]).toMatch(/^model: .*illegal_transition/s);
  });
});
