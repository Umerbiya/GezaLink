/**
 * Phase 3.6 against the real schema: the management requirements list and its
 * filters, bulk reassign, the advisor roster reads, the listing's interested
 * requirements, and the two workflow reports.
 *
 * Every case runs inside ONE Prisma transaction that is rolled back. Each builds its
 * own city so counts are exact however much data the replica already holds — a
 * `city_admin` actor is scoped to that city, which is also what the scope assertions
 * rely on. Skips without `DATABASE_URL`; `verify-phase3.sh` runs it with the replica.
 */

import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '@Gezalink/database';

import type { Actor } from '../domain/permissions';
import type { Db } from '../domain/customers';
import {
  bulkReassignRequirements, getAdvisorLiveRequirements, getRequirementsForListing,
  listRequirementsOversight, listScopeAdvisors,
} from '../domain/oversight';
import { getIntakeReport, getRequirementsFunnel } from '../domain/requirement-reports';

const hasDatabase = Boolean(process.env.DATABASE_URL);

const PHASE_2_5 = { fn: 'public._requirement_advisor_candidates', migration: '20261003130000_workflow_advisor_ops' };

class Rollback extends Error {
  constructor(readonly result: unknown) {
    super('rollback');
  }
}

async function rolledBack<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  try {
    await prisma.$transaction(
      async (t) => {
        throw new Rollback(await fn(t));
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
  } catch (e) {
    if (e instanceof Rollback) return e.result as T;
    throw e;
  }
  throw new Error('unreachable');
}

async function raw<T extends Record<string, unknown>>(tx: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return tx.$queryRawUnsafe<T[]>(sql, ...params);
}

async function uuid(tx: Db, sql: string, params: unknown[] = []): Promise<string> {
  const rows = await raw<{ id: string }>(tx, sql, params);
  if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}: ${sql}`);
  return rows[0].id;
}

/** A city with two sub-cities, an intake agent, advisors, customers and requirements — all rolled back. */
async function world(tx: Db) {
  const cityId = await uuid(tx, `INSERT INTO cities (name) VALUES ('OV City ' || gen_random_uuid()) RETURNING id`);
  const subA = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'OV Sub A') RETURNING id`, [cityId]);
  const subB = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'OV Sub B') RETURNING id`, [cityId]);
  const otherCity = await uuid(tx, `INSERT INTO cities (name) VALUES ('OV Other ' || gen_random_uuid()) RETURNING id`);
  const otherSub = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'OV Other Sub') RETURNING id`, [otherCity]);

  const ownerId = await uuid(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'OV Owner', 'tenant') RETURNING id`);
  const agentId = await uuid(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'OV Agent', 'intake_agent') RETURNING id`);
  await tx.$executeRawUnsafe(`INSERT INTO intake_city_assignments (profile_id, city_id) VALUES ($1::uuid, $2::uuid)`, agentId, cityId);

  const advisor = async (name: string, sub: string = subA, status = 'active') => {
    const id = await uuid(
      tx,
      `INSERT INTO profiles (id, full_name, role, assignment_status) VALUES (gen_random_uuid(), $1, 'advisor', $2::"AssignmentStatus") RETURNING id`,
      [name, status],
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO advisor_profiles (id, assigned_sub_city_id) VALUES ($1::uuid, $2::uuid)`,
      id, sub,
    );
    return id;
  };

  const customer = (name: string) =>
    uuid(tx, `INSERT INTO customers (full_name, created_by_id) VALUES ($1, $2::uuid) RETURNING id`, [name, agentId]);

  /** A requirement written straight to the table — the list only reads it. */
  const requirement = async (
    inCity: string,
    inSub: string | null,
    o: { status?: string; advisorId?: string | null; name?: string; createdBy?: string | null; createdAt?: string; qualified?: boolean; closeReason?: string } = {},
  ) => {
    const status = o.status ?? 'new';
    const closed = ['fulfilled', 'cancelled', 'expired'].includes(status);
    const customerId = await customer(o.name ?? 'OV Customer');
    return uuid(
      tx,
      `INSERT INTO property_requirements
         (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id, created_by_id,
          qualified_at, created_at, last_activity_at, closed_at, close_reason)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::"RequirementStatus", 'rent', $5::uuid, $6::uuid,
               $7, COALESCE($8::timestamptz, now()), COALESCE($8::timestamptz, now()),
               $9, $10::"RequirementCloseReason")
       RETURNING id`,
      [
        customerId, inCity, inSub, status, o.advisorId ?? null, o.createdBy ?? null,
        o.qualified ? new Date() : null, o.createdAt ?? null,
        closed ? new Date() : null, o.closeReason ?? (status === 'cancelled' ? 'customer_cancelled' : null),
      ],
    );
  };

  const cityAdmin: Actor = { id: agentId, role: 'city_admin', assignmentStatus: 'active', cityIds: [cityId] };
  const subAdmin: Actor = { id: agentId, role: 'subcity_admin', assignmentStatus: 'active', cityIds: [cityId], subCityIds: [subA] };
  const intake: Actor = { id: agentId, role: 'intake_agent', assignmentStatus: 'active', cityIds: [cityId] };
  const otherCityAdmin: Actor = { id: agentId, role: 'city_admin', assignmentStatus: 'active', cityIds: [otherCity] };

  return { cityId, subA, subB, otherCity, otherSub, ownerId, agentId, advisor, customer, requirement, cityAdmin, subAdmin, intake, otherCityAdmin };
}

describe.skipIf(!hasDatabase)('Phase 3.6 — oversight and reports (database)', () => {
  beforeAll(async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(`SELECT to_regproc('${PHASE_2_5.fn}') IS NOT NULL AS ok`);
    if (!rows[0]?.ok) throw new Error(`DATABASE_URL has no ${PHASE_2_5.fn}: apply migration ${PHASE_2_5.migration} first.`);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('lists only the actor’s scope, and a requested city can only narrow it', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const adv = await w.advisor('OV Adv');
      const mine = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: adv, name: 'Mine' });
      await w.requirement(w.otherCity, w.otherSub, { status: 'active', advisorId: adv, name: 'Elsewhere' });

      const own = await listRequirementsOversight(w.cityAdmin, {}, {}, tx);
      expect(own.rows.map((r) => r.id)).toEqual([mine]);

      // Asking for another city's id returns nothing: the filter is ANDed onto the scope.
      const widened = await listRequirementsOversight(w.cityAdmin, { cityId: w.otherCity }, {}, tx);
      expect(widened.rows).toEqual([]);

      // And the other city's admin sees theirs, not ours.
      const theirs = await listRequirementsOversight(w.otherCityAdmin, {}, {}, tx);
      expect(theirs.rows.map((r) => r.customer.name)).toEqual(['Elsewhere']);
    });
  });

  it('filters by status, sub-city, advisor and age; a sub-city admin sees only their sub-city', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const a1 = await w.advisor('OV A1');
      const a2 = await w.advisor('OV A2', w.subB);
      const old = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: a1, createdAt: '2026-01-01T00:00:00Z' });
      const fresh = await w.requirement(w.cityId, w.subB, { status: 'paused', advisorId: a2 });
      const newOne = await w.requirement(w.cityId, w.subA, { status: 'new' });
      const done = await w.requirement(w.cityId, w.subA, { status: 'cancelled' });

      const ids = async (a: Actor, f = {}) => (await listRequirementsOversight(a, f, {}, tx)).rows.map((r) => r.id).sort();
      expect(await ids(w.cityAdmin)).toEqual([old, fresh, newOne].sort()); // `open` by default: no cancelled one
      expect(await ids(w.cityAdmin, { status: 'closed' })).toEqual([done]);
      expect(await ids(w.cityAdmin, { status: 'paused' })).toEqual([fresh]);
      expect(await ids(w.cityAdmin, { subCityId: w.subB })).toEqual([fresh]);
      expect(await ids(w.cityAdmin, { advisorId: a1 })).toEqual([old]);
      expect(await ids(w.cityAdmin, { minAgeDays: 30 })).toEqual([old]);
      expect(await ids(w.cityAdmin, { unassigned: true })).toEqual([newOne]);
      expect(await ids(w.subAdmin)).toEqual([old, newOne].sort()); // sub A only, not B's paused one
    });
  });

  it('intake sees only new + qualifying, whatever status they ask for', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const adv = await w.advisor('OV Adv');
      const intakeRow = await w.requirement(w.cityId, w.subA, { status: 'qualifying' });
      await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: adv });
      const res = await listRequirementsOversight(w.intake, { status: 'active' }, {}, tx);
      expect(res.rows.map((r) => r.id)).toEqual([intakeRow]);
    });
  });

  it('flags a requirement whose advisor is blocked or revoked, and the filter finds exactly those', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const fine = await w.advisor('OV Fine');
      const blocked = await w.advisor('OV Blocked');
      const revoked = await w.advisor('OV Revoked');
      const ok = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: fine });
      const b = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: blocked });
      const r = await w.requirement(w.cityId, w.subA, { status: 'paused', advisorId: revoked });
      await tx.$executeRawUnsafe(`UPDATE staff_assignments SET status = 'blocked' WHERE role = 'advisor' AND profile_id = $1::uuid`, blocked);
      await tx.$executeRawUnsafe(`UPDATE staff_assignments SET status = 'revoked' WHERE role = 'advisor' AND profile_id = $1::uuid`, revoked);

      const all = await listRequirementsOversight(w.cityAdmin, {}, {}, tx);
      const flagged = Object.fromEntries(all.rows.map((x) => [x.id, x.needsReassignment]));
      expect(flagged).toEqual({ [ok]: false, [b]: true, [r]: true });

      const only = await listRequirementsOversight(w.cityAdmin, { needsReassignment: true }, {}, tx);
      expect(only.rows.map((x) => x.id).sort()).toEqual([b, r].sort());
      expect(only.rows.find((x) => x.id === r)?.advisor?.assignmentStatus).toBe('revoked');
    });
  });

  it('lists the advisors in reach, with who can be a target and how loaded they are', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const a = await w.advisor('OV A');
      const blocked = await w.advisor('OV Blocked', w.subB);
      await tx.$executeRawUnsafe(`UPDATE staff_assignments SET status = 'blocked' WHERE role = 'advisor' AND profile_id = $1::uuid`, blocked);
      await tx.$executeRawUnsafe(`UPDATE profiles SET assignment_status = 'blocked' WHERE id = $1::uuid`, blocked);
      const foreign = await w.advisor('OV Foreign', w.otherSub);
      await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: a });
      await w.requirement(w.cityId, w.subA, { status: 'paused', advisorId: a });
      await w.requirement(w.cityId, w.subA, { status: 'cancelled', advisorId: a });

      const roster = await listScopeAdvisors(w.cityAdmin, tx);
      const byId = Object.fromEntries(roster.map((x) => [x.id, x]));
      expect(Object.keys(byId).sort()).toEqual([a, blocked].sort()); // not the other city's
      expect(byId[a]).toMatchObject({ eligible: true, liveRequirements: 2 });
      expect(byId[blocked]).toMatchObject({ eligible: false, assignmentStatus: 'blocked' });
      expect(byId[foreign]).toBeUndefined();

      // A sub-city admin only sees their own sub-city's advisors.
      expect((await listScopeAdvisors(w.subAdmin, tx)).map((x) => x.id)).toEqual([a]);
    });
  });

  it('bulk reassign moves each row on its own and reports the ones that did not move', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const from = await w.advisor('OV From');
      const to = await w.advisor('OV To');
      const r1 = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: from });
      const r2 = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: from });
      const r3 = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: from });
      const closed = await w.requirement(w.cityId, w.subA, { status: 'cancelled', advisorId: from });

      // r2 was read with a different advisor than it now has: a stale screen must lose.
      const res = await bulkReassignRequirements(
        [
          { requirementId: r1, expectedAdvisorId: from },
          { requirementId: r2, expectedAdvisorId: to },
          { requirementId: r3, expectedAdvisorId: from },
          { requirementId: closed, expectedAdvisorId: from },
        ],
        to,
        'Rebalancing the sub-city',
        w.cityAdmin,
        tx,
      );

      expect(res.moved).toBe(2);
      expect(res.failed).toBe(2);
      const outcome = Object.fromEntries(res.outcomes.map((o) => [o.requirementId, o]));
      expect(outcome[r1].ok).toBe(true);
      expect(outcome[r3].ok).toBe(true);
      expect(outcome[r2].code).toBe('assignment_conflict');
      expect(outcome[closed].code).toBe('requirement_closed');

      const owner = async (id: string) =>
        (await tx.propertyRequirement.findUniqueOrThrow({ where: { id }, select: { current_advisor_id: true } })).current_advisor_id;
      expect(await owner(r1)).toBe(to);
      expect(await owner(r3)).toBe(to);
      expect(await owner(r2)).toBe(from); // a failed row is untouched, not half-moved
      expect(await owner(closed)).toBe(from);

      // One history row per move, with the shared note.
      const events = await tx.requirementAdvisorEvent.findMany({
        where: { requirement_id: { in: [r1, r2, r3] }, reason: 'manual_reassignment' },
        select: { requirement_id: true, note: true, to_advisor_id: true },
      });
      expect(events.map((e) => e.requirement_id).sort()).toEqual([r1, r3].sort());
      expect(events.every((e) => e.note === 'Rebalancing the sub-city' && e.to_advisor_id === to)).toBe(true);
    });
  });

  it('bulk reassign to an advisor who cannot take work fails every row and moves nothing', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const from = await w.advisor('OV From');
      const blocked = await w.advisor('OV Blocked');
      await tx.$executeRawUnsafe(`UPDATE staff_assignments SET status = 'blocked' WHERE role = 'advisor' AND profile_id = $1::uuid`, blocked);
      await tx.$executeRawUnsafe(`UPDATE profiles SET assignment_status = 'blocked' WHERE id = $1::uuid`, blocked);
      const r1 = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: from });

      const res = await bulkReassignRequirements([{ requirementId: r1 }], blocked, 'why', w.cityAdmin, tx);
      expect(res.moved).toBe(0);
      expect(res.outcomes[0].code).toBe('advisor_not_eligible');
      expect((await tx.propertyRequirement.findUniqueOrThrow({ where: { id: r1 } })).current_advisor_id).toBe(from);
    });
  });

  it('bulk reassign cannot reach a requirement outside the actor’s scope', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const from = await w.advisor('OV From', w.otherSub);
      const to = await w.advisor('OV To');
      const foreign = await w.requirement(w.otherCity, w.otherSub, { status: 'active', advisorId: from });
      const res = await bulkReassignRequirements([{ requirementId: foreign }], to, 'why', w.cityAdmin, tx);
      expect(res.moved).toBe(0);
      expect(res.outcomes[0].code).toBe('FORBIDDEN');
      expect((await tx.propertyRequirement.findUniqueOrThrow({ where: { id: foreign } })).current_advisor_id).toBe(from);
    });
  });

  it('an advisor’s live requirements are the open ones they own, within the admin’s scope', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const adv = await w.advisor('OV Adv');
      const live = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: adv, name: 'Live' });
      await w.requirement(w.cityId, w.subA, { status: 'cancelled', advisorId: adv });
      expect((await getAdvisorLiveRequirements(adv, w.cityAdmin, tx)).map((r) => r.id)).toEqual([live]);
      // Another city's admin has no scope over this advisor's work.
      expect(await getAdvisorLiveRequirements(adv, w.otherCityAdmin, tx)).toEqual([]);
      // A sub-city admin reaches it through the advisor's own sub-city.
      expect((await getAdvisorLiveRequirements(adv, w.subAdmin, tx)).map((r) => r.id)).toEqual([live]);
    });
  });

  it('shows the requirements interested in a listing, only to a role that can see that listing’s place', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const adv = await w.advisor('OV Adv');
      const listingId = await uuid(
        tx,
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id, status, is_public, updated_at)
         VALUES ('OV Listing', 50000, 'apartment'::"PropertyType", 'rent', $1::uuid, 'owner_self_listed', $2::uuid, 'active'::"ListingStatus", true, now())
         RETURNING id`,
        [w.subA, w.ownerId],
      );
      const req = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: adv, name: 'Interested' });
      await tx.$executeRawUnsafe(
        `INSERT INTO requirement_listings (requirement_id, listing_id, status, source) VALUES ($1::uuid, $2::uuid, 'interested', 'advisor_match')`,
        req, listingId,
      );

      const rows = await getRequirementsForListing(listingId, w.cityAdmin, tx);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ requirementId: req, shortlistStatus: 'interested', customerName: 'Interested', advisorName: 'OV Adv' });
      expect(await getRequirementsForListing(listingId, w.otherCityAdmin, tx)).toEqual([]);
      // The sub-city admin of the listing's own sub-city sees it; a role with no scope sees nothing.
      expect(await getRequirementsForListing(listingId, w.subAdmin, tx)).toHaveLength(1);
      // A broker holds no requirement scope: refused outright or empty — never the names.
      const broker = await getRequirementsForListing(listingId, { ...w.cityAdmin, role: 'local_broker' }, tx).then((r) => r, () => 'refused');
      expect(broker === 'refused' || (Array.isArray(broker) && broker.length === 0)).toBe(true);
    });
  });

  it('the funnel is a cohort: each step narrows the one before, and exits are reported by reason', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const adv = await w.advisor('OV Adv');
      await w.requirement(w.cityId, w.subA, { status: 'new' });
      await w.requirement(w.cityId, w.subA, { status: 'qualifying' });
      await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: adv, qualified: true });
      await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: adv, qualified: true });
      await w.requirement(w.cityId, w.subA, { status: 'cancelled', qualified: true, closeReason: 'found_elsewhere' });
      // Outside the city: never counted.
      await w.requirement(w.otherCity, w.otherSub, { status: 'active', advisorId: adv, qualified: true });

      const f = await getRequirementsFunnel(w.cityAdmin, {}, tx);
      const counts = Object.fromEntries(f.steps.map((s) => [s.key, s.count]));
      expect(counts).toMatchObject({ created: 5, qualified: 3, active: 2, showing: 0, offer: 0, accepted: 0, fulfilled: 0 });
      for (let i = 1; i < f.steps.length; i += 1) expect(f.steps[i].count).toBeLessThanOrEqual(f.steps[i - 1].count);
      expect(f.steps[1].conversionFromPrev).toBe(60);
      expect(f.stillOpen).toBe(4);
      expect(f.exits).toEqual([{ status: 'cancelled', reason: 'found_elsewhere', count: 1 }]);

      // A date range that excludes today empties the cohort without erroring.
      const none = await getRequirementsFunnel(w.cityAdmin, { dateFrom: '2001-01-01', dateTo: '2001-01-02' }, tx);
      expect(none.steps[0].count).toBe(0);
      expect(none.steps.every((s) => Number.isFinite(s.shareOfCohort))).toBe(true);
    });
  });

  it('the intake report counts what each agent handled, how it ended, and what they qualified', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const adv = await w.advisor('OV Adv');
      const otherAgent = await uuid(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'OV Agent 2', 'intake_agent') RETURNING id`);

      // The agent opened two requirements and qualified one.
      const qualifiedReq = await w.requirement(w.cityId, w.subA, { status: 'active', advisorId: adv, createdBy: w.agentId, qualified: true });
      const openReq = await w.requirement(w.cityId, w.subA, { status: 'new', createdBy: w.agentId });
      const req = async (id: string) => (await tx.propertyRequirement.findUniqueOrThrow({ where: { id }, select: { customer_id: true } })).customer_id;

      // Back-dated rows are guarded (`fn_guard_backfill_only`); the transaction-local
      // switch is what the Phase 1.8 backfill itself uses, and it dies with the rollback.
      await tx.$executeRawUnsafe(`SELECT set_config('gezalink.backfill', 'on', true)`);
      const inquiry = (customerId: string, requirementId: string | null, by: string | null, outcome: string | null, note: string | null, minutes: number) =>
        tx.$executeRawUnsafe(
          `INSERT INTO inquiries (channel, customer_id, requirement_id, handled_at, handled_by_id, outcome, outcome_note, created_at)
           VALUES ('phone_call'::"InquiryChannel", $1::uuid, $2::uuid,
                   CASE WHEN $4::text IS NULL THEN NULL ELSE now() END, $3::uuid, $4::"InquiryOutcome", $5,
                   now() - ($6 || ' minutes')::interval)`,
          customerId, requirementId, by, outcome, note, String(minutes),
        );
      await inquiry(await req(qualifiedReq), qualifiedReq, w.agentId, 'linked', null, 30);
      await inquiry(await req(openReq), openReq, w.agentId, 'linked', null, 90);
      await inquiry(await req(openReq), null, w.agentId, 'unreachable', 'no answer x3', 10);
      await inquiry(await req(qualifiedReq), null, otherAgent, 'spam', null, 5);
      await inquiry(await req(openReq), null, null, null, null, 1); // still open

      const team = await getIntakeReport(w.cityAdmin, {}, tx);
      expect(team.selfScoped).toBe(false);
      expect(team.totals).toMatchObject({ received: 5, handled: 4, open: 1, linked: 2, unreachable: 1, spam: 1 });
      expect(team.totals.unreachableRate).toBeCloseTo(0.25);
      expect(team.requirements).toMatchObject({ created: 2, qualified: 1 });
      expect(team.backlog).toMatchObject({ openInquiries: 1, awaitingQualification: 1 });

      const me = team.perAgent.find((a) => a.agentId === w.agentId)!;
      expect(me).toMatchObject({ handled: 3, linked: 2, unreachable: 1, opened: 2, qualified: 1 });
      expect(me.qualificationRate).toBeCloseTo(0.5);
      expect(me.unreachableRate).toBeCloseTo(1 / 3);
      expect(team.perAgent.find((a) => a.agentId === otherAgent)).toMatchObject({ handled: 1, spam: 1 });

      // An intake agent sees only their own row, and no team backlog.
      const mine = await getIntakeReport(w.intake, {}, tx);
      expect(mine.selfScoped).toBe(true);
      expect(mine.backlog).toBeNull();
      expect(mine.perAgent.map((a) => a.agentId)).toEqual([w.agentId]);
      expect(mine.totals).toMatchObject({ handled: 3, linked: 2, unreachable: 1 });

      // Another city's admin sees none of it.
      const elsewhere = await getIntakeReport(w.otherCityAdmin, {}, tx);
      expect(elsewhere.totals.received).toBe(0);
      expect(elsewhere.perAgent).toEqual([]);
    });
  });
});
