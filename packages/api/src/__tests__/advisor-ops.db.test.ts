/**
 * Phase 2.5 against the real schema: assignment, the candidate picker, the
 * shortlist, activities, follow-ups, listing availability and the advisor's
 * queues.
 *
 * Every case runs inside ONE Prisma transaction that is rolled back, so a run
 * leaves no row behind. Skips without `DATABASE_URL`; `verify-phase3.sh` runs it
 * with the replica attached.
 *
 * What only a database can say, and so what is asserted here rather than mocked:
 *
 * - **The picker and the resolver read the same rows.** `_requirement_advisor_
 *   candidates` is the one tier definition; the defect it closes (docs/crm/03
 *   §4: an empty picker where the resolver would have found someone) is a
 *   disagreement between two queries, and a mock of either would pin the mock.
 * - **Scenario E** (§2.5): a reassignment moves the owner, writes one event,
 *   carries the open follow-ups, and strips the previous owner of their grant.
 * - **A revocation hands work on, or parks it.** `active → paused` is the only
 *   legal edge out of `active` that is not terminal, so a brief with nobody to
 *   take it must land there; `new`/`qualifying` have no such edge and surface in
 *   the "Needs reassignment" list instead.
 * - **A shortlist write never moves a requirement.**
 */

import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';
import { isDomainError } from '../domain/errors';
import { isPermissionDenied, type Actor } from '../domain/permissions';
import type { Db } from '../domain/customers';
import { createRequirement, qualifyRequirement } from '../domain/requirements';
import {
  handleAdvisorAssignmentChange,
  listCandidateAdvisors,
  listRequirementsNeedingReassignment,
  reassignRequirement,
} from '../domain/assignment';
import { getActivityTimeline, logActivity } from '../domain/activities';
import { completeFollowUp, getFollowUpQueue, scheduleFollowUp } from '../domain/follow-ups';
import {
  getMatchingListings,
  getShortlist,
  setShortlistStatus,
  suggestListing,
} from '../domain/shortlist';
import {
  confirmListingAvailable,
  logListerCall,
  reportListingUnavailable,
} from '../domain/listing-availability';
import { getAdvisorDashboard, getMyRequirements } from '../domain/advisor-queues';
import { getAdvisorReport } from '../domain/advisor-report';

const hasDatabase = Boolean(process.env.DATABASE_URL);

/** Phase 2.5's own object; a database without it would "pass" by not refusing. */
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

let sp = 0;
/** The code a caller sees: a DomainError code, `FORBIDDEN` for the matrix, or the bare SQL message. */
async function attempt(tx: Db, fn: () => Promise<unknown>): Promise<string> {
  const name = `sp_r25_${++sp}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
  try {
    await fn();
    return '__no_error__';
  } catch (e) {
    return isDomainError(e) ? e.code : isPermissionDenied(e) ? e.appError.code : extractPgMessage(e);
  } finally {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
  }
}

async function raw<T extends Record<string, unknown>>(tx: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return tx.$queryRawUnsafe<T[]>(sql, ...params);
}

async function uuid(tx: Db, sql: string, params: unknown[] = []): Promise<string> {
  const rows = await raw<{ id: string }>(tx, sql, params);
  if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}: ${sql}`);
  return rows[0].id;
}

/**
 * One city with two sub-cities, an intake agent, a super_admin actor, an owner,
 * listings, and a helper that makes advisors in either sub-city.
 *
 * Only ONE city is active so a listing-less brief can pick one
 * (Phase 2.3 deviation 4). A second, inactive city carries the "platform tier"
 * advisor the picker defect was about.
 */
async function world(tx: Db) {
  const cityId = await uuid(tx, `INSERT INTO cities (name) VALUES ('R25 City ' || gen_random_uuid()) RETURNING id`);
  const subCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'R25 Sub') RETURNING id`, [cityId]);
  const subCityBId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'R25 Sub B') RETURNING id`, [cityId]);
  await tx.$executeRawUnsafe(`UPDATE cities SET is_active = false WHERE id <> $1::uuid`, cityId);

  const farCityId = await uuid(tx, `INSERT INTO cities (name, is_active) VALUES ('R25 Far ' || gen_random_uuid(), false) RETURNING id`);
  const farSubCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'R25 Far Sub') RETURNING id`, [farCityId]);

  const ownerId = await uuid(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'R25 Owner', 'tenant') RETURNING id`,
  );
  const agentId = await uuid(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'R25 Agent', 'intake_agent') RETURNING id`,
  );
  await tx.$executeRawUnsafe(`INSERT INTO intake_city_assignments (profile_id, city_id) VALUES ($1::uuid, $2::uuid)`, agentId, cityId);

  const makeAdvisor = async (name: string, inSubCity: string = subCityId) => {
    const id = await uuid(
      tx,
      `INSERT INTO profiles (id, full_name, role, assignment_status)
       VALUES (gen_random_uuid(), $1, 'advisor', 'active') RETURNING id`,
      [name],
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO advisor_profiles (id, assigned_sub_city_id, assignment_status) VALUES ($1::uuid, $2::uuid, 'active')`,
      id,
      inSubCity,
    );
    return id;
  };

  const advisorActor = (id: string, inSubCity: string = subCityId, inCity: string = cityId): Actor => ({
    id,
    role: 'advisor',
    assignmentStatus: 'active',
    cityIds: [inCity],
    subCityIds: [inSubCity],
  });

  const listing = async (
    title: string,
    over: { price?: number; bedrooms?: number; status?: string; managed?: boolean; subCity?: string; type?: string } = {},
  ) => {
    const id = await uuid(
      tx,
      `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id,
                             status, is_public, is_high_value, updated_at)
       VALUES ($1, $2, $3::"PropertyType", 'rent', $4::uuid, 'owner_self_listed', $5::uuid, $6::"ListingStatus", true, $7, now())
       RETURNING id`,
      [title, over.price ?? 90000, over.type ?? 'apartment', over.subCity ?? subCityId, ownerId, over.status ?? 'active', over.managed ?? true],
    );
    // `trg_set_listing_high_value` derives the flag from the price at activation;
    // the tests want it as stated.
    await tx.$executeRawUnsafe(`UPDATE listings SET is_high_value = $2 WHERE id = $1::uuid`, id, over.managed ?? true);
    if (over.bedrooms !== undefined) {
      await tx.$executeRawUnsafe(
        `INSERT INTO property_metadata (id, bedrooms) VALUES ($1::uuid, $2)
         ON CONFLICT (id) DO UPDATE SET bedrooms = EXCLUDED.bedrooms`,
        id,
        over.bedrooms,
      );
    }
    return id;
  };

  const customer = async (name: string, phone: string) => {
    const id = await uuid(tx, `INSERT INTO customers (full_name, created_by_id) VALUES ($1, $2::uuid) RETURNING id`, [name, agentId]);
    await tx.$executeRawUnsafe(
      `INSERT INTO customer_contacts (customer_id, kind, value, is_primary) VALUES ($1::uuid, 'phone', $2, true)`,
      id,
      phone,
    );
    return id;
  };

  const agent: Actor = { id: agentId, role: 'intake_agent', assignmentStatus: 'active', cityIds: [cityId] };
  const superAdmin: Actor = { id: agentId, role: 'super_admin', assignmentStatus: 'active' };

  /** A qualified, `active` requirement owned by the first advisor that exists. */
  const activeRequirement = async (phone: string, criteria: Record<string, unknown> = {}) => {
    const customerId = await customer('R25 Customer ' + phone.slice(-4), phone);
    const { requirementId } = await createRequirement(customerId, { sub_city_id: subCityId }, agent, tx);
    await qualifyRequirement(requirementId, { criteria: { purpose: 'rent', ...criteria } }, agent, tx);
    return { requirementId, customerId };
  };

  return {
    cityId, subCityId, subCityBId, farCityId, farSubCityId, ownerId, agentId, agent, superAdmin,
    makeAdvisor, advisorActor, listing, customer, activeRequirement,
  };
}

async function req(tx: Db, id: string) {
  return tx.propertyRequirement.findUniqueOrThrow({
    where: { id },
    select: { status: true, current_advisor_id: true, last_activity_at: true },
  });
}

async function revoke(tx: Db, advisorId: string) {
  await tx.$executeRawUnsafe(`UPDATE advisor_profiles SET assignment_status = 'revoked' WHERE id = $1::uuid`, advisorId);
  await tx.$executeRawUnsafe(`UPDATE profiles SET assignment_status = 'revoked' WHERE id = $1::uuid`, advisorId);
}

describe.skipIf(!hasDatabase)('Phase 2.5 — advisor operations (database)', () => {
  beforeAll(async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(
      `SELECT to_regproc('${PHASE_2_5.fn}') IS NOT NULL AS ok`,
    );
    if (!rows[0]?.ok) {
      throw new Error(`DATABASE_URL has no ${PHASE_2_5.fn}: apply migration ${PHASE_2_5.migration} first.`);
    }
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // -------------------------------------------------------------------------
  // The picker and the resolver
  // -------------------------------------------------------------------------

  describe('listCandidateAdvisors', () => {
    it('includes the platform tier: a city with no advisors still has a non-empty picker', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        // Nobody in the requirement's city at all — only an advisor in another city.
        const far = await w.makeAdvisor('R25 Far Advisor', w.farSubCityId);
        const customerId = await w.customer('R25 Empty City', '+251911250001');
        const { requirementId } = await createRequirement(customerId, { sub_city_id: w.subCityId }, w.agent, tx);

        const rows = await listCandidateAdvisors(requirementId, w.superAdmin, tx);
        expect(rows.map((r) => r.id)).toEqual([far]);
        expect(rows[0].tier).toBe('platform');
      });
    });

    it('orders by tier, then load, and labels the tier', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const sameSub = await w.makeAdvisor('R25 Same Sub');
        const sameCity = await w.makeAdvisor('R25 Same City', w.subCityBId);
        const far = await w.makeAdvisor('R25 Far', w.farSubCityId);
        const customerId = await w.customer('R25 Tiers', '+251911250002');
        const { requirementId } = await createRequirement(customerId, { sub_city_id: w.subCityId }, w.agent, tx);

        const rows = await listCandidateAdvisors(requirementId, w.superAdmin, tx);
        expect(rows.map((r) => [r.id, r.tier])).toEqual([
          [sameSub, 'sub_city'],
          [sameCity, 'city'],
          [far, 'platform'],
        ]);
      });
    });

    it('excludes blocked and revoked advisors — the resolver’s own rule', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const ok = await w.makeAdvisor('R25 Ok');
        const blocked = await w.makeAdvisor('R25 Blocked');
        const revoked = await w.makeAdvisor('R25 Revoked');
        await tx.$executeRawUnsafe(`UPDATE advisor_profiles SET assignment_status = 'blocked' WHERE id = $1::uuid`, blocked);
        await tx.$executeRawUnsafe(`UPDATE profiles SET assignment_status = 'blocked' WHERE id = $1::uuid`, blocked);
        await revoke(tx, revoked);
        const customerId = await w.customer('R25 Excl', '+251911250003');
        const { requirementId } = await createRequirement(customerId, { sub_city_id: w.subCityId }, w.agent, tx);

        const rows = await listCandidateAdvisors(requirementId, w.superAdmin, tx);
        expect(rows.map((r) => r.id)).toEqual([ok]);
      });
    });

    it('agrees with resolve_requirement_advisor: the resolver never picks someone the picker omits', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        await w.makeAdvisor('R25 A');
        await w.makeAdvisor('R25 B', w.subCityBId);
        await w.makeAdvisor('R25 C', w.farSubCityId);
        const customerId = await w.customer('R25 Agree', '+251911250004');
        const { requirementId } = await createRequirement(customerId, { sub_city_id: w.subCityId }, w.agent, tx);

        const offered = new Set((await listCandidateAdvisors(requirementId, w.superAdmin, tx)).map((r) => r.id));
        for (let i = 0; i < 12; i++) {
          const [{ id }] = await raw<{ id: string }>(tx, `SELECT public.resolve_requirement_advisor($1::uuid) AS id`, [requirementId]);
          expect(offered.has(id)).toBe(true);
        }
      });
    });

    it('carries continuity: the advisor who already owns the customer’s other brief is tier 0', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        await w.makeAdvisor('R25 Continuity');
        await w.makeAdvisor('R25 Other');
        const { requirementId: first, customerId } = await w.activeRequirement('+251911250005');
        // The resolver's tiebreak between two equally loaded advisors is random,
        // so the continuity advisor is whoever actually took the first brief.
        const owner = (await req(tx, first)).current_advisor_id;
        expect(owner).not.toBeNull();
        const { requirementId: second } = await createRequirement(customerId, { sub_city_id: w.subCityId }, w.agent, tx);

        const rows = await listCandidateAdvisors(second, w.superAdmin, tx);
        const top = rows[0];
        expect(top.tier).toBe('continuity');
        expect(top.id).toBe(owner);
      });
    });

    it('refuses an advisor — their cell on requirement.reassign is a dash', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Nosy');
        const { requirementId } = await w.activeRequirement('+251911250006');
        expect(await attempt(tx, () => listCandidateAdvisors(requirementId, w.advisorActor(a), tx))).toBe('FORBIDDEN');
      });
    });
  });

  // -------------------------------------------------------------------------
  // Scenario E and the revoke test — §2.5 acceptance criteria
  // -------------------------------------------------------------------------

  describe('ACCEPTANCE: reassignment (Scenario E)', () => {
    it('A → B: owner moves, one event, open follow-ups move, A is FORBIDDEN, B owns it in the queues', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Advisor A');
        const { requirementId } = await w.activeRequirement('+251911250010');
        expect((await req(tx, requirementId)).current_advisor_id).toBe(a);
        const b = await w.makeAdvisor('R25 Advisor B');
        const actorA = w.advisorActor(a);
        const actorB = w.advisorActor(b);

        // A promised a call-back, which is assigned to A as the brief's owner.
        const fu = await scheduleFollowUp(
          { requirementId, reason: 'internal_follow_up', dueAt: new Date(Date.now() + 3 * 86_400_000) },
          actorA,
          tx,
        );
        expect(fu.assignedTo?.id).toBe(a);

        const before = await tx.requirementAdvisorEvent.count({ where: { requirement_id: requirementId } });
        const res = await reassignRequirement(requirementId, b, 'A is on leave', w.superAdmin, { expectedCurrent: a }, tx);
        expect(res).toMatchObject({ fromAdvisorId: a, toAdvisorId: b });

        // current_advisor_id = B, and exactly one new event.
        expect((await req(tx, requirementId)).current_advisor_id).toBe(b);
        const events = await tx.requirementAdvisorEvent.findMany({
          where: { requirement_id: requirementId },
          orderBy: { created_at: 'asc' },
        });
        expect(events.length).toBe(before + 1);
        expect(events[events.length - 1]).toMatchObject({
          from_advisor_id: a,
          to_advisor_id: b,
          reason: 'manual_reassignment',
          note: 'A is on leave',
        });

        // The open follow-up went with it.
        const moved = await tx.followUp.findUniqueOrThrow({ where: { id: fu.id }, select: { assigned_to_id: true, status: true } });
        expect(moved).toEqual({ assigned_to_id: b, status: 'scheduled' });

        // A is FORBIDDEN on the requirement — for the narrative and the shortlist alike.
        expect(await attempt(tx, () => logActivity({ requirementId, type: 'note', body: 'still mine?' }, actorA, tx))).toBe('FORBIDDEN');
        expect(await attempt(tx, () => suggestListing(requirementId, 'x', null, actorA, tx))).toBe('FORBIDDEN');

        // The advisor read models show B, and no longer A.
        expect((await getMyRequirements(actorB, {}, {}, tx)).map((r) => r.id)).toEqual([requirementId]);
        expect(await getMyRequirements(actorA, {}, {}, tx)).toEqual([]);
        expect((await getFollowUpQueue(actorB, 'upcoming', {}, tx)).map((r) => r.id)).toContain(fu.id);
        expect(await getFollowUpQueue(actorA, 'upcoming', {}, tx)).toEqual([]);
      });
    });

    it('requires a note, and a stale expectation is assignment_conflict', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Adv A2');
        const { requirementId } = await w.activeRequirement('+251911250011');
        const b = await w.makeAdvisor('R25 Adv B2');
        const c = await w.makeAdvisor('R25 Adv C2');

        expect(await attempt(tx, () => reassignRequirement(requirementId, b, '  ', w.superAdmin, {}, tx))).toBe(
          'reassignment_note_required',
        );
        // The UI read `c` as the owner; it is `a`.
        expect(await attempt(tx, () => reassignRequirement(requirementId, b, 'x', w.superAdmin, { expectedCurrent: c }, tx))).toBe(
          'assignment_conflict',
        );
        expect(await attempt(tx, () => reassignRequirement(requirementId, a, 'x', w.superAdmin, {}, tx))).toBe('advisor_unchanged');
      });
    });
  });

  describe('ACCEPTANCE: revocation (handleAdvisorAssignmentChange)', () => {
    it('hands every live requirement to a successor', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Leaving');
        const r1 = await w.activeRequirement('+251911250020');
        const r2 = await w.activeRequirement('+251911250021');
        const b = await w.makeAdvisor('R25 Staying');

        await revoke(tx, a);
        const res = await handleAdvisorAssignmentChange(a, 'revoked', { actorId: w.superAdmin.id }, tx);

        expect(res.reassigned.map((x) => x.requirementId).sort()).toEqual([r1.requirementId, r2.requirementId].sort());
        expect(res.reassigned.every((x) => x.toAdvisorId === b)).toBe(true);
        expect(res.paused).toEqual([]);
        for (const r of [r1, r2]) {
          const row = await req(tx, r.requirementId);
          expect(row.current_advisor_id).toBe(b);
          expect(row.status).toBe('active');
        }
        const ev = await tx.requirementAdvisorEvent.findFirstOrThrow({
          where: { requirement_id: r1.requirementId, reason: 'advisor_revoked' },
        });
        expect(ev).toMatchObject({ from_advisor_id: a, to_advisor_id: b, actor_id: w.superAdmin.id });
      });
    });

    it('PAUSES an active requirement when nobody else can take it — and says so in the list', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Only');
        const { requirementId } = await w.activeRequirement('+251911250022');

        await revoke(tx, a);
        const res = await handleAdvisorAssignmentChange(a, 'revoked', { actorId: w.superAdmin.id }, tx);

        expect(res.paused).toEqual([requirementId]);
        expect(res.reassigned).toEqual([]);
        const row = await req(tx, requirementId);
        expect(row.status).toBe('paused');
        expect(row.current_advisor_id).toBe(a);

        const needs = await listRequirementsNeedingReassignment(w.superAdmin, {}, tx);
        expect(needs.map((n) => n.requirementId)).toContain(requirementId);
      });
    });

    it('a paused requirement resumes when an admin reassigns it', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Only 2');
        const { requirementId } = await w.activeRequirement('+251911250023');
        await revoke(tx, a);
        await handleAdvisorAssignmentChange(a, 'revoked', { actorId: w.superAdmin.id }, tx);
        const b = await w.makeAdvisor('R25 Late Hire');

        await reassignRequirement(requirementId, b, 'new hire', w.superAdmin, {}, tx);
        const row = await req(tx, requirementId);
        expect(row).toMatchObject({ status: 'active', current_advisor_id: b });
        const needs = await listRequirementsNeedingReassignment(w.superAdmin, {}, tx);
        expect(needs.map((n) => n.requirementId)).not.toContain(requirementId);
      });
    });

    it('blocked and active move nothing', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Blocked Adv');
        const { requirementId } = await w.activeRequirement('+251911250024');
        await w.makeAdvisor('R25 Spare');

        for (const status of ['blocked', 'active'] as const) {
          const res = await handleAdvisorAssignmentChange(a, status, { actorId: w.superAdmin.id }, tx);
          expect(res.reassigned).toEqual([]);
          expect(res.paused).toEqual([]);
        }
        expect(await req(tx, requirementId)).toMatchObject({ status: 'active', current_advisor_id: a });
      });
    });

    it('leaves a new/qualifying brief with the revoked advisor and reports it as stranded', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Only 3');
        const customerId = await w.customer('R25 Stranded', '+251911250025');
        const { requirementId } = await createRequirement(customerId, { sub_city_id: w.subCityId }, w.agent, tx);
        // Hand it to the advisor while it is still `new` (intake assigning a fresh brief).
        await tx.$executeRawUnsafe(
          `SELECT public._assign_requirement_advisor($1::uuid, $2::uuid, 'initial_assignment'::"AdvisorChangeReason", $3::uuid, NULL, NULL)`,
          requirementId,
          a,
          w.agentId,
        );
        expect(await req(tx, requirementId)).toMatchObject({ status: 'new', current_advisor_id: a });

        await revoke(tx, a);
        const res = await handleAdvisorAssignmentChange(a, 'revoked', { actorId: w.superAdmin.id }, tx);
        // `new → paused` is not a legal edge, so it must not be attempted.
        expect(res).toMatchObject({ reassigned: [], paused: [], stranded: [requirementId] });
        expect((await req(tx, requirementId)).status).toBe('new');
        expect((await listRequirementsNeedingReassignment(w.superAdmin, {}, tx)).map((n) => n.requirementId)).toContain(
          requirementId,
        );
      });
    });
  });

  // -------------------------------------------------------------------------
  // Shortlist
  // -------------------------------------------------------------------------

  describe('shortlist', () => {
    it('suggests, upserts, and never demotes an interested listing', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Shortlister');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250030');
        const listingId = await w.listing('R25 Flat 1');

        const first = await suggestListing(requirementId, listingId, ' near the office ', actor, tx);
        expect(first).toMatchObject({ status: 'suggested', source: 'advisor_match', note: 'near the office' });

        const interested = await setShortlistStatus(first.id, 'interested', null, actor, tx);
        expect(interested.status).toBe('interested');
        // Suggesting it again must not demote it; the note is refreshed.
        const again = await suggestListing(requirementId, listingId, 'second look', actor, tx);
        expect(again).toMatchObject({ id: first.id, status: 'interested', note: 'second look' });
        expect(await tx.requirementListing.count({ where: { requirement_id: requirementId } })).toBe(1);
      });
    });

    it('a deliberate re-suggest revives a rejected listing, keeping its source', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Reviver');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250031');
        const listingId = await w.listing('R25 Flat 2');
        const row = await suggestListing(requirementId, listingId, null, actor, tx);
        await setShortlistStatus(row.id, 'rejected', 'too far', actor, tx);

        const revived = await suggestListing(requirementId, listingId, null, actor, tx);
        expect(revived).toMatchObject({ id: row.id, status: 'suggested', source: 'advisor_match', note: 'too far' });
      });
    });

    it('NEVER touches the requirement’s status or owner', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Static');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250032');
        const l1 = await w.listing('R25 Flat 3');
        const l2 = await w.listing('R25 Flat 4');
        const before = await req(tx, requirementId);

        const r1 = await suggestListing(requirementId, l1, null, actor, tx);
        const r2 = await suggestListing(requirementId, l2, null, actor, tx);
        await setShortlistStatus(r1.id, 'interested', null, actor, tx);
        await setShortlistStatus(r2.id, 'rejected', null, actor, tx);
        await setShortlistStatus(r1.id, 'unavailable', null, actor, tx);

        const after = await req(tx, requirementId);
        expect(after.status).toBe(before.status);
        expect(after.current_advisor_id).toBe(before.current_advisor_id);
      });
    });

    it('refuses a closed, non-managed, inactive or missing listing', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Picky');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250033');
        const unmanaged = await w.listing('R25 Unmanaged', { managed: false });
        const closed = await w.listing('R25 Closed', { status: 'rented' });

        expect(await attempt(tx, () => suggestListing(requirementId, unmanaged, null, actor, tx))).toBe('listing_not_managed');
        expect(await attempt(tx, () => suggestListing(requirementId, closed, null, actor, tx))).toBe('listing_not_active');
        expect(
          await attempt(tx, () => suggestListing(requirementId, '00000000-0000-0000-0000-000000000000', null, actor, tx)),
        ).toBe('listing_not_found');
      });
    });

    it('is read-only on a closed requirement, even for super_admin', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Closer');
        const { requirementId } = await w.activeRequirement('+251911250034');
        const listingId = await w.listing('R25 Flat 5');
        await tx.$executeRawUnsafe(
          `SELECT public._transition_requirement($1::uuid, 'cancelled'::"RequirementStatus", $2::uuid, 'other'::"RequirementCloseReason", 'test')`,
          requirementId,
          a,
        );
        expect(await attempt(tx, () => suggestListing(requirementId, listingId, null, w.superAdmin, tx))).toBe('requirement_closed');
      });
    });

    it('matches on the brief: bedrooms are a minimum, shortlisted listings are withheld', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Matcher');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250035', { bedrooms_min: 2, budget_max: 100000 });
        const three = await w.listing('R25 Three Bed', { bedrooms: 3, price: 80000 });
        const one = await w.listing('R25 One Bed', { bedrooms: 1, price: 80000 });
        const pricey = await w.listing('R25 Pricey', { bedrooms: 3, price: 500000 });
        const otherCity = await w.listing('R25 Far', { bedrooms: 3, price: 80000, subCity: w.farSubCityId });
        const draft = await w.listing('R25 Draft', { bedrooms: 3, price: 80000, status: 'draft' });
        const unmanaged = await w.listing('R25 Unmanaged', { bedrooms: 3, price: 80000, managed: false });

        const ids = (await getMatchingListings(requirementId, actor, tx)).map((m) => m.id);
        expect(ids).toContain(three);
        for (const excluded of [one, pricey, otherCity, draft, unmanaged]) expect(ids).not.toContain(excluded);

        await suggestListing(requirementId, three, null, actor, tx);
        expect((await getMatchingListings(requirementId, actor, tx)).map((m) => m.id)).not.toContain(three);
        expect((await getShortlist(requirementId, actor, tx)).map((s) => s.listingId)).toEqual([three]);
      });
    });

    it('matches only the owner’s briefs: another advisor is FORBIDDEN', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        await w.makeAdvisor('R25 Owner Adv');
        const { requirementId } = await w.activeRequirement('+251911250036');
        const other = await w.makeAdvisor('R25 Other Adv');
        expect(await attempt(tx, () => getMatchingListings(requirementId, w.advisorActor(other), tx))).toBe('FORBIDDEN');
      });
    });
  });

  // -------------------------------------------------------------------------
  // Listing availability
  // -------------------------------------------------------------------------

  describe('listing availability', () => {
    it('confirm stamps last_verified_at, files a note, and closes an open chase', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Verifier');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250040');
        const listingId = await w.listing('R25 Verify Me');

        await logListerCall(listingId, requirementId, 'no_answer', null, actor, tx);
        const res = await confirmListingAvailable(listingId, actor, { requirementId }, tx);

        expect(res.chasesResolved).toBe(1);
        const l = await tx.listing.findUniqueOrThrow({ where: { id: listingId }, select: { last_verified_at: true, status: true } });
        expect(l.last_verified_at).not.toBeNull();
        expect(l.status).toBe('active');
        const task = await tx.listerVerificationTask.findFirstOrThrow({ where: { listing_id: listingId } });
        expect(task).toMatchObject({ status: 'resolved', outcome: 'confirmed_available', requirement_id: requirementId });
        // Nothing about the requirement moved.
        expect((await req(tx, requirementId)).status).toBe('active');
      });
    });

    it('a dial that reached nobody opens ONE chase and counts every attempt; a connected one does not', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Dialer');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250041');
        const listingId = await w.listing('R25 Ring Ring');

        const one = await logListerCall(listingId, requirementId, 'no_answer', null, actor, tx);
        const two = await logListerCall(listingId, requirementId, 'busy', null, actor, tx);
        expect(two.taskId).toBe(one.taskId);
        expect([one.attemptCount, two.attemptCount]).toEqual([1, 2]);

        const reached = await logListerCall(listingId, requirementId, 'connected', 'Still free, viewing welcome', actor, tx);
        expect(reached).toMatchObject({ taskId: null, attemptCount: null });
        expect(await tx.listerVerificationTask.count({ where: { listing_id: listingId } })).toBe(1);

        // Every dial is an activity with the listing as context.
        const calls = await tx.activity.findMany({ where: { listing_id: listingId, type: 'call' }, orderBy: { created_at: 'asc' } });
        expect(calls.map((c) => c.disposition)).toEqual(['no_answer', 'busy', 'connected']);
        expect(calls.every((c) => c.direction === 'outbound' && c.requirement_id === requirementId && c.actor_id === a)).toBe(true);

        expect(await attempt(tx, () => logListerCall(listingId, requirementId, 'connected', '  ', actor, tx))).toBe('note_required');
        expect(await attempt(tx, () => logListerCall(listingId, requirementId, 'wat', null, actor, tx))).toBe('invalid_input');
      });
    });

    it('with no requirement the dial is on the chase alone — there is no customer to narrate', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const listingId = await w.listing('R25 Orphan Dial');
        const res = await logListerCall(listingId, null, 'no_answer', null, w.superAdmin, tx);
        expect(res.activityId).toBeNull();
        expect(res.attemptCount).toBe(1);
      });
    });

    it('unavailable moves the LISTING, not the requirement, and records why', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Reporter');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250042');
        const listingId = await w.listing('R25 Gone');
        const row = await suggestListing(requirementId, listingId, null, actor, tx);

        const res = await reportListingUnavailable(listingId, 'already_rented', actor, { requirementId }, tx);
        expect(res).toMatchObject({ listingStatus: 'rented_outside_platform', reason: 'already_rented' });
        expect((await tx.listing.findUniqueOrThrow({ where: { id: listingId }, select: { status: true } })).status).toBe(
          'rented_outside_platform',
        );
        // The requirement is untouched — "the property disappears" is an edge case, not a case closure.
        // Its shortlist row is not: Phase 2.9's listing-unavailable cascade (a trigger on
        // listings.status) marks it unavailable, so every path that closes a listing does the same.
        expect(await req(tx, requirementId)).toMatchObject({ status: 'active', current_advisor_id: a });
        expect((await tx.requirementListing.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('unavailable');
        const audit = await tx.auditLog.findFirstOrThrow({ where: { entity_type: 'listing', entity_id: listingId, action: 'status_change' } });
        expect(audit.actor_id).toBe(a);
      });
    });

    it('price_changed leaves the listing active and flags the price; it needs a valid one', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Pricer');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250043');
        const listingId = await w.listing('R25 Repriced');

        expect(await attempt(tx, () => reportListingUnavailable(listingId, 'price_changed', actor, { requirementId }, tx))).toBe('invalid_input');
        expect(
          await attempt(tx, () => reportListingUnavailable(listingId, 'price_changed', actor, { requirementId, newPrice: 'abc' }, tx)),
        ).toBe('invalid_input');

        const res = await reportListingUnavailable(listingId, 'price_changed', actor, { requirementId, newPrice: '75000' }, tx);
        expect(res.listingStatus).toBeNull();
        expect((await tx.listing.findUniqueOrThrow({ where: { id: listingId }, select: { status: true } })).status).toBe('active');
        const flag = await tx.auditLog.findFirstOrThrow({ where: { entity_type: 'listing', entity_id: listingId, action: 'admin_override' } });
        expect(flag.new_value).toMatchObject({ suggested_price: '75000.00' });
      });
    });

    it('does not overwrite a real outcome: a rented listing cannot be "reported unavailable"', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Late');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250044');
        const listingId = await w.listing('R25 Already Rented', { status: 'rented' });
        expect(await attempt(tx, () => reportListingUnavailable(listingId, 'owner_changed_mind', actor, { requirementId }, tx))).toBe(
          'listing_not_active',
        );
      });
    });

    it('authorizes against the requirement: an advisor who does not own it is FORBIDDEN, and one with none cannot act', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        await w.makeAdvisor('R25 Real Owner');
        const { requirementId } = await w.activeRequirement('+251911250045');
        const stranger = await w.makeAdvisor('R25 Stranger');
        const listingId = await w.listing('R25 Contested');

        expect(await attempt(tx, () => confirmListingAvailable(listingId, w.advisorActor(stranger), { requirementId }, tx))).toBe('FORBIDDEN');
        // Without a requirement an advisor has no scope at all — "owner of the requirement" needs one.
        expect(await attempt(tx, () => confirmListingAvailable(listingId, w.advisorActor(stranger), {}, tx))).toBe('FORBIDDEN');
        // Intake, in the city, may.
        expect(await attempt(tx, () => confirmListingAvailable(listingId, w.agent, {}, tx))).toBe('__no_error__');
      });
    });
  });

  // -------------------------------------------------------------------------
  // Activities and follow-ups, as the advisor uses them
  // -------------------------------------------------------------------------

  describe('activities and follow-ups', () => {
    it('a follow-up defaults to the owning advisor even when intake files it', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Assignee');
        const { requirementId } = await w.activeRequirement('+251911250050');
        const fu = await scheduleFollowUp(
          { requirementId, reason: 'missed_call', dueAt: new Date(Date.now() - 60_000) },
          w.superAdmin,
          tx,
        );
        expect(fu.assignedTo?.id).toBe(a);
        expect(fu.bucket).toBe('overdue');

        const done = await completeFollowUp(fu.id, 'spoke to them', w.advisorActor(a), tx);
        expect(done.status).toBe('completed');
        expect(await attempt(tx, () => completeFollowUp(fu.id, 'again', w.advisorActor(a), tx))).not.toBe('__no_error__');
      });
    });

    it('timeline: the requirement’s activities, newest first, and the actor’s own', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Narrator');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250051');

        await logActivity({ requirementId, type: 'note', body: 'first' }, actor, tx);
        await logActivity({ requirementId, type: 'call', disposition: 'no_answer' }, actor, tx);
        const t = await getActivityTimeline({ kind: 'requirement', requirementId }, actor, {}, tx);
        expect(t.length).toBe(2);
        expect(t[0].createdAt.getTime()).toBeGreaterThanOrEqual(t[1].createdAt.getTime());
        expect((await getActivityTimeline({ kind: 'self' }, actor, {}, tx)).length).toBe(2);
      });
    });
  });

  // -------------------------------------------------------------------------
  // The advisor's queues
  // -------------------------------------------------------------------------

  describe('advisor queues', () => {
    it('derives next actions from the children, most urgent first, scoped to the owner', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Worker');
        const actor = w.advisorActor(a);
        const fresh = await w.activeRequirement('+251911250060');
        const matched = await w.activeRequirement('+251911250061');
        const due = await w.activeRequirement('+251911250062');

        // `fresh`: untouched -> needs first contact.
        // `matched`: contacted + shortlisted -> monitoring.
        await logActivity({ requirementId: matched.requirementId, type: 'call', disposition: 'connected', body: 'hi' }, actor, tx);
        await suggestListing(matched.requirementId, await w.listing('R25 Q Flat'), null, actor, tx);
        // `due`: a follow-up is overdue -> follow_up_due, ranked first.
        await scheduleFollowUp({ requirementId: due.requirementId, reason: 'missed_call', dueAt: new Date(Date.now() - 3_600_000) }, actor, tx);

        const mine = await getMyRequirements(actor, {}, {}, tx);
        expect(mine.map((r) => [r.id, r.nextAction])).toEqual([
          [due.requirementId, 'follow_up_due'],
          [fresh.requirementId, 'needs_first_contact'],
          [matched.requirementId, 'monitoring'],
        ]);
        expect(mine[0].nextAction).toBe('follow_up_due');

        expect((await getMyRequirements(actor, { nextAction: 'monitoring' }, {}, tx)).map((r) => r.id)).toEqual([matched.requirementId]);

        const dash = await getAdvisorDashboard(actor, {}, tx);
        expect(dash.cards.live).toBe(3);
        expect(dash.cards.byNextAction.follow_up_due).toBe(1);
        expect(dash.cards.byNextAction.needs_first_contact).toBe(1);
        expect(dash.cards.byNextAction.monitoring).toBe(1);
        expect(dash.cards.followUpsDue).toBe(1);
        // `monitoring` is counted, not listed.
        expect(dash.requirements.map((r) => r.id)).toEqual([due.requirementId, fresh.requirementId]);

        // Another advisor sees none of it.
        const other = await w.makeAdvisor('R25 Idle');
        expect(await getMyRequirements(w.advisorActor(other), {}, {}, tx)).toEqual([]);
        expect((await getAdvisorDashboard(w.advisorActor(other), {}, tx)).cards.live).toBe(0);
      });
    });

    it('a paused brief is not nagged about, and is counted on its own', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Parker');
        const actor = w.advisorActor(a);
        const { requirementId } = await w.activeRequirement('+251911250063');
        await tx.$executeRawUnsafe(
          `SELECT public._transition_requirement($1::uuid, 'paused'::"RequirementStatus", $2::uuid, NULL, 'test')`,
          requirementId,
          a,
        );
        const dash = await getAdvisorDashboard(actor, {}, tx);
        expect(dash.cards).toMatchObject({ live: 1, paused: 1 });
        expect(dash.requirements).toEqual([]);
        expect((await getMyRequirements(actor, { status: 'paused' }, {}, tx)).map((r) => r.id)).toEqual([requirementId]);
      });
    });

    it("splits showings into the ones I run and the ones I handed over — executor, not owner, decides", async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R33 Owner Adv');
        const actorA = w.advisorActor(a);
        const mine = await w.activeRequirement('+251911330001');
        // Made *after* qualification: with two advisors in the sub-city the resolver
        // could hand the brief to either, and this test is about who owns it.
        const b = await w.makeAdvisor('R33 Cover Adv');
        const actorB = w.advisorActor(b);
        const listingId = await w.listing('R33 Flat');

        const noon = new Date();
        noon.setHours(12, 0, 0, 0);
        const inTwoDays = new Date(noon.getTime() + 2 * 86_400_000);
        const book = (when: Date, executor: string, status: 'confirmed' | 'completed' = 'confirmed') =>
          tx.showingRequest.create({
            data: {
              listing_id: listingId,
              client_id: w.ownerId,
              customer_id: mine.customerId,
              requirement_id: mine.requirementId,
              status_v2: status,
              scheduled_at: when,
              assigned_rep_id: executor,
            },
            select: { id: true },
          });

        const runByA = await book(noon, a); // my brief, I run it, today
        const runByB = await book(inTwoDays, b); // my brief, B runs it, later
        const coverB = await book(noon, b); // my brief, B runs it, today

        const dashA = await getAdvisorDashboard(actorA, { now: noon }, tx);
        expect(dashA.showingsConducting.map((s) => s.id)).toEqual([runByA.id]);
        expect(dashA.showingsDelegated.map((s) => s.id).sort()).toEqual([runByB.id, coverB.id].sort());
        expect(dashA.showingsDelegated.every((s) => s.executor?.id === b)).toBe(true);
        expect(dashA.cards).toMatchObject({ showingsConducting: 1, showingsDelegated: 2 });

        // B owns no requirement, yet still has two visits to run: owning a brief is not executing a visit.
        const dashB = await getAdvisorDashboard(actorB, { now: noon }, tx);
        expect(dashB.cards.live).toBe(0);
        expect(dashB.showingsConducting.map((s) => s.id)).toEqual([coverB.id]);
        expect(dashB.showingsDelegated).toEqual([]);
        // Later than today is not "today".
        expect(dashB.showingsConducting.map((s) => s.id)).not.toContain(runByB.id);
      });
    });

    it('reports on the requirements I own: contact time, showings run and handled, offers, follow-ups', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R33 Report Adv');
        const actor = w.advisorActor(a);
        const contacted = await w.activeRequirement('+251911330010');
        await w.activeRequirement('+251911330011'); // never contacted
        const listingId = await w.listing('R33 Report Flat');

        await logActivity({ requirementId: contacted.requirementId, type: 'call', disposition: 'connected', body: 'hi' }, actor, tx);
        // A note is work, not contact: it must not count as the first contact.
        await logActivity({ requirementId: contacted.requirementId, type: 'note', body: 'prep' }, actor, tx);

        const done = await tx.showingRequest.create({
          data: {
            listing_id: listingId,
            client_id: w.ownerId,
            customer_id: contacted.customerId,
            requirement_id: contacted.requirementId,
            status_v2: 'completed',
            outcome_v2: 'interested',
            scheduled_at: new Date(),
            assigned_rep_id: a,
            executed_by_id: a,
          },
          select: { id: true },
        });
        expect(done.id).toBeTruthy();

        await scheduleFollowUp({ requirementId: contacted.requirementId, reason: 'missed_call', dueAt: new Date(Date.now() + 3_600_000) }, actor, tx);

        const report = await getAdvisorReport(actor, tx);
        expect(report.requirements).toMatchObject({ handled: 2, live: 2, fulfilled: 0, fulfilmentRate: 0 });
        expect(report.responsiveness.contacted).toBe(1);
        expect(report.responsiveness.contactRate).toBe(0.5);
        expect(report.responsiveness.avgHoursToFirstContact).not.toBeNull();
        expect(report.showings).toMatchObject({ total: 1, completed: 1, interested: 1, conversionRate: 1, conducted: 1 });
        expect(report.followUps).toMatchObject({ total: 1, completed: 0, missed: 0 });

        // Another advisor's scorecard is empty: nothing of mine leaks into it.
        const other = await w.makeAdvisor('R33 Other Adv');
        const empty = await getAdvisorReport(w.advisorActor(other), tx);
        expect(empty.requirements.handled).toBe(0);
        expect(empty.showings).toMatchObject({ total: 0, conducted: 0 });
        expect(empty.responsiveness.avgHoursToFirstContact).toBeNull();
      });
    });

    it('refuses a revoked actor outright', async () => {
      await rolledBack(async (tx) => {
        const w = await world(tx);
        const a = await w.makeAdvisor('R25 Gone Adv');
        const actor: Actor = { ...w.advisorActor(a), assignmentStatus: 'revoked' };
        expect(await attempt(tx, () => getAdvisorDashboard(actor, {}, tx))).toBe('FORBIDDEN');
      });
    });
  });
});
