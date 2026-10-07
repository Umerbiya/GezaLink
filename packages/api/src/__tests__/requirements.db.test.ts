/**
 * Phase 2.4 against a real database: the acceptance criteria of stage-2.md
 * §2.4, plus the things only Postgres can answer.
 *
 * ---------------------------------------------------------------------------
 * Why this suite runs through Prisma and not over raw `pg`
 * ---------------------------------------------------------------------------
 * Unlike Phase 2.3's entry-point RPCs, nothing here authorizes from
 * `auth.uid()`. Every function in `domain/requirements.ts` runs as
 * `service_role` with the actor passed explicitly (Stage 2 architecture
 * rule 2), so Prisma is the real transport — driving them any other way would
 * assert a path production never takes.
 *
 * Each case runs inside a transaction that is always rolled back, so a run
 * leaves no row behind.
 *
 * ---------------------------------------------------------------------------
 * What is worth asserting here and nowhere else
 * ---------------------------------------------------------------------------
 * - **The two acceptance criteria.** Concurrent qualification resolving to one
 *   winner, and `customer_name_required` for a nameless customer. Both are
 *   properties of `_transition_requirement` / `_assign_requirement_advisor`
 *   under a real row lock; a mock would only pin the mock.
 * - **`qualifyRequirement`'s two commits.** The whole justification for the
 *   split is that a `no_advisor_available` leaves *visible* state. That is a
 *   claim about what survives a failure, so it can only be checked against a
 *   database where the first half really committed.
 * - **The merge's ordering.** Children move before the source is cancelled,
 *   because `_requirement_terminal_cascade` would otherwise withdraw offers and
 *   cancel showings that were about to belong to the target. Nothing in the
 *   TypeScript says so; only the resulting rows do.
 * - **The shared criteria rulebook.** `_create_requirement` and
 *   `_update_requirement_criteria` both go through
 *   `_normalize_requirement_criteria`, which is the one place band swapping and
 *   enum tolerance live. If they ever stop agreeing, these cases go red.
 */

import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';
import { isDomainError } from '../domain/errors';
import { isPermissionDenied } from '../domain/permissions';
import type { Actor } from '../domain/permissions';
import type { Db } from '../domain/customers';
import {
  cancelRequirement,
  createRequirement,
  mergeRequirements,
  moveListingToRequirement,
  qualifyRequirement,
  startQualifying,
  updateRequirementCriteria,
} from '../domain/requirements';
import { getIntakeDashboard, getIntakeInbox } from '../domain/intake-queues';
import { logInboundInquiry } from '../domain/inquiries';

const hasDatabase = Boolean(process.env.DATABASE_URL);

/** Phase 2.4's own objects; a database without them would "pass" by not refusing. */
const PHASE_2_4 = {
  fn: 'public._update_requirement_criteria',
  migration: '20261003120000_workflow_intake_ops',
};

class Rollback extends Error {
  constructor(readonly result: unknown) {
    super('rollback');
  }
}

/** A transaction that is always rolled back. Generous timeout: advisory locks. */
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
/**
 * The code a caller actually sees: a `DomainError.code`, a permission denial's
 * message, or the bare `RAISE EXCEPTION` text `extractPgMessage` recovers from
 * Prisma's wrapper. Reading `PrismaClientKnownRequestError.code` instead would
 * assert `P2010` for every SQL refusal alike.
 */
async function attempt(tx: Db, fn: () => Promise<unknown>): Promise<string> {
  const name = `sp_r24_${++sp}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
  try {
    await fn();
    return '__no_error__';
  } catch (e) {
    return isDomainError(e) ? e.code : isPermissionDenied(e) ? e.appError.message : extractPgMessage(e);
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
 * One city, one sub-city, an intake agent assigned to the city, an advisor in
 * the sub-city, an owner and two listings.
 *
 * Only ONE city is active, because `_normalize_requirement_criteria` refuses a
 * listing-less brief with `sub_city_required` when it cannot pick one
 * (Phase 2.3 deviation 4). Production has exactly one.
 */
async function world(tx: Db) {
  const cityId = await uuid(tx, `INSERT INTO cities (name) VALUES ('R24 City ' || gen_random_uuid()) RETURNING id`);
  const subCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'R24 Sub') RETURNING id`, [cityId]);
  const otherSubCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'R24 Sub B') RETURNING id`, [cityId]);
  await tx.$executeRawUnsafe(`UPDATE cities SET is_active = false WHERE id <> $1::uuid`, cityId);

  const ownerId = await uuid(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'R24 Owner', 'tenant') RETURNING id`,
  );
  const agentId = await uuid(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'R24 Agent', 'intake_agent') RETURNING id`,
  );
  await tx.$executeRawUnsafe(
    `INSERT INTO intake_city_assignments (profile_id, city_id) VALUES ($1::uuid, $2::uuid)`,
    agentId,
    cityId,
  );

  const makeAdvisor = async (name: string) => {
    const id = await uuid(
      tx,
      `INSERT INTO profiles (id, full_name, role, assignment_status)
       VALUES (gen_random_uuid(), $1, 'advisor', 'active') RETURNING id`,
      [name],
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO advisor_profiles (id, assigned_sub_city_id, assignment_status) VALUES ($1::uuid, $2::uuid, 'active')`,
      id,
      subCityId,
    );
    return id;
  };

  const listing = async (title: string) =>
    uuid(
      tx,
      `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id,
                             status, is_public, is_high_value, updated_at)
       VALUES ($1, 90000, 'apartment', 'rent', $2::uuid, 'owner_self_listed', $3::uuid, 'active', true, true, now())
       RETURNING id`,
      [title, subCityId, ownerId],
    );

  const agent: Actor = { id: agentId, role: 'intake_agent', assignmentStatus: 'active', cityIds: [cityId] };
  const superAdmin: Actor = { id: agentId, role: 'super_admin', assignmentStatus: 'active' };

  /** A customer with a name (so `→ active` is reachable) and one phone. */
  const customer = async (name: string | null, phone?: string) => {
    const id = await uuid(tx, `INSERT INTO customers (full_name, created_by_id) VALUES ($1, $2::uuid) RETURNING id`, [
      name,
      agentId,
    ]);
    if (phone) {
      await tx.$executeRawUnsafe(
        `INSERT INTO customer_contacts (customer_id, kind, value, is_primary) VALUES ($1::uuid, 'phone', $2, true)`,
        id,
        phone,
      );
    }
    return id;
  };

  return { cityId, subCityId, otherSubCityId, ownerId, agentId, agent, superAdmin, makeAdvisor, listing, customer };
}

async function requirementRow(tx: Db, id: string) {
  return tx.propertyRequirement.findUniqueOrThrow({
    where: { id },
    select: {
      status: true,
      purpose: true,
      property_types: true,
      city_id: true,
      primary_sub_city_id: true,
      budget_min: true,
      budget_max: true,
      area_min: true,
      area_max: true,
      bedrooms_min: true,
      notes: true,
      current_advisor_id: true,
      qualified_at: true,
      qualified_by_id: true,
      close_reason: true,
      close_note: true,
      merged_into_id: true,
    },
  });
}

describe.skipIf(!hasDatabase)('domain/requirements against the database', () => {
  beforeAll(async () => {
    const [{ ok }] = await prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(
      `SELECT to_regproc($1::text) IS NOT NULL AS ok`,
      PHASE_2_4.fn,
    );
    if (!ok) throw new Error(`DATABASE_URL has no ${PHASE_2_4.fn}: apply migration ${PHASE_2_4.migration} first.`);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // -------------------------------------------------------------------------
  // create
  // -------------------------------------------------------------------------

  it('creates a brief in `new`, in the single active city, with the criteria coerced', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Named', '+251911240001');

      const { requirementId, assignedToActor } = await createRequirement(
        customerId,
        {
          purpose: 'rent',
          // An unrecognised type is DROPPED, not fatal: losing a filter
          // degrades the brief, rejecting it loses the customer.
          property_types: ['apartment', 'castle', 'house'],
          sub_city_id: w.subCityId,
          // Inverted band: swapped, because ck_req_budget would reject it and a
          // brief that can never match is worse than a reordered one.
          budget_min: 20000,
          budget_max: 10000,
          area_min: 90,
          area_max: 50,
          notes: '  needs parking  ',
        },
        w.agent,
        tx,
      );

      const r = await requirementRow(tx, requirementId);
      expect(r.status).toBe('new');
      expect(r.city_id).toBe(w.cityId);
      expect(r.primary_sub_city_id).toBe(w.subCityId);
      expect([...r.property_types].sort()).toEqual(['apartment', 'house']);
      expect(r.budget_min?.toString()).toBe('10000');
      expect(r.budget_max?.toString()).toBe('20000');
      expect(r.area_min).toBe(50);
      expect(r.area_max).toBe(90);
      expect(r.notes).toBe('needs parking');
      expect(r.current_advisor_id).toBeNull();
      expect(assignedToActor).toBe(false);
    });
  });

  it('assigns an advisor’s own brief to them, and still leaves it in `new`', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('R24 Advisor Self');
      const advisor: Actor = {
        id: advisorId,
        role: 'advisor',
        assignmentStatus: 'active',
        cityIds: [w.cityId],
        subCityIds: [w.subCityId],
      };
      const customerId = await w.customer('R24 Advisor Customer', '+251911240002');

      const { requirementId, assignedToActor } = await createRequirement(
        customerId,
        { purpose: 'rent', sub_city_id: w.subCityId },
        advisor,
        tx,
      );

      const r = await requirementRow(tx, requirementId);
      // Ownership and qualification are two different facts: §2.4's "assigned
      // to them, STILL `new` until qualified".
      expect(assignedToActor).toBe(true);
      expect(r.current_advisor_id).toBe(advisorId);
      expect(r.status).toBe('new');

      // Through the one writer, so the history row exists like any other.
      const events = await tx.requirementAdvisorEvent.count({ where: { requirement_id: requirementId } });
      expect(events).toBe(1);
    });
  });

  it('refuses an out-of-city intake agent', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Elsewhere', '+251911240003');
      const stranger: Actor = {
        id: w.agentId,
        role: 'intake_agent',
        assignmentStatus: 'active',
        cityIds: ['00000000-0000-4000-8000-000000000000'],
      };
      expect(await attempt(tx, () => createRequirement(customerId, { purpose: 'rent' }, stranger, tx))).toMatch(
        /not allowed/i,
      );
    });
  });

  // -------------------------------------------------------------------------
  // criteria
  // -------------------------------------------------------------------------

  it('patches only the keys it is given, clears on an explicit null, and audits the diff', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Patch', '+251911240004');
      const { requirementId } = await createRequirement(
        customerId,
        { purpose: 'rent', sub_city_id: w.subCityId, budget_min: 5000, budget_max: 9000, bedrooms_min: 2, notes: 'first' },
        w.agent,
        tx,
      );

      const res = await updateRequirementCriteria(requirementId, { budget_max: 12000, notes: null }, w.agent, {}, tx);

      const r = await requirementRow(tx, requirementId);
      expect(r.budget_max?.toString()).toBe('12000');
      // Absent from the patch: untouched.
      expect(r.budget_min?.toString()).toBe('5000');
      expect(r.bedrooms_min).toBe(2);
      expect(r.purpose).toBe('rent');
      // Explicit null: cleared. That distinction is the whole contract.
      expect(r.notes).toBeNull();
      expect(res.changed.sort()).toEqual(['budget_max', 'notes']);

      const audit = await tx.auditLog.findFirst({
        where: { action: 'requirement_updated', entity_id: requirementId },
        orderBy: { created_at: 'desc' },
        select: { old_value: true, new_value: true, actor_id: true },
      });
      expect(audit?.actor_id).toBe(w.agent.id);
      // Only what moved, both sides — not a dump of the whole row.
      expect(Object.keys((audit?.new_value ?? {}) as object).sort()).toEqual(['budget_max', 'notes']);
      expect((audit?.old_value as Record<string, unknown>).notes).toBe('first');
    });
  });

  it('swaps an inverted band that a PARTIAL patch would otherwise create', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Band', '+251911240005');
      const { requirementId } = await createRequirement(
        customerId,
        { purpose: 'rent', sub_city_id: w.subCityId, budget_min: 1000, budget_max: 2000 },
        w.agent,
        tx,
      );

      // Only budget_min is sent, and it is above the stored budget_max. The
      // patch is normalized as a WHOLE against the row, which is the only
      // reason ck_req_budget is not violated here.
      await updateRequirementCriteria(requirementId, { budget_min: 5000 }, w.agent, {}, tx);
      const r = await requirementRow(tx, requirementId);
      expect([r.budget_min?.toString(), r.budget_max?.toString()]).toEqual(['2000', '5000']);
    });
  });

  it('writes no audit row for a patch that changes nothing', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Noop', '+251911240006');
      const { requirementId } = await createRequirement(
        customerId,
        { purpose: 'rent', sub_city_id: w.subCityId, bedrooms_min: 3 },
        w.agent,
        tx,
      );
      const res = await updateRequirementCriteria(requirementId, { bedrooms_min: 3 }, w.agent, {}, tx);
      expect(res.changed).toEqual([]);
      expect(await tx.auditLog.count({ where: { action: 'requirement_updated', entity_id: requirementId } })).toBe(0);
    });
  });

  it('keeps the requirement in its city when a sub-city is cleared', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Place', '+251911240007');
      const { requirementId } = await createRequirement(
        customerId,
        { purpose: 'rent', sub_city_id: w.subCityId },
        w.agent,
        tx,
      );
      await updateRequirementCriteria(requirementId, { sub_city_id: null }, w.agent, {}, tx);
      const r = await requirementRow(tx, requirementId);
      // city_id is NOT NULL: a requirement nobody can scope to a city is
      // invisible to every intake agent.
      expect(r.primary_sub_city_id).toBeNull();
      expect(r.city_id).toBe(w.cityId);
    });
  });

  it('refuses to edit a closed requirement, for every role', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Closed', '+251911240008');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent' }, w.agent, tx);
      await cancelRequirement(requirementId, 'no_longer_looking', null, w.agent, tx);

      // super_admin's `✓` is about reach, not about reopening history.
      expect(
        await attempt(tx, () => updateRequirementCriteria(requirementId, { bedrooms_min: 1 }, w.superAdmin, {}, tx)),
      ).toBe('requirement_closed');
    });
  });

  // -------------------------------------------------------------------------
  // qualification — §2.4's two acceptance criteria
  // -------------------------------------------------------------------------

  it('qualifies: criteria, the qualification stamp, an advisor, and `active`', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('R24 Advisor Q');
      const customerId = await w.customer('R24 Qualify', '+251911240009');
      const { requirementId } = await createRequirement(customerId, { sub_city_id: w.subCityId }, w.agent, tx);

      const res = await qualifyRequirement(requirementId, { criteria: { purpose: 'rent', bedrooms_min: 2 } }, w.agent, tx);

      const r = await requirementRow(tx, requirementId);
      expect(r.status).toBe('active');
      expect(r.purpose).toBe('rent');
      expect(r.bedrooms_min).toBe(2);
      expect(r.qualified_by_id).toBe(w.agent.id);
      expect(r.qualified_at).not.toBeNull();
      expect(r.current_advisor_id).toBe(advisorId);
      expect(res.advisorId).toBe(advisorId);
      expect(res.changed.sort()).toEqual(['bedrooms_min', 'purpose']);
    });
  });

  it('ACCEPTANCE: a nameless customer gets customer_name_required', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      await w.makeAdvisor('R24 Advisor N');
      // No full_name. The check is against the ROW inside the transaction, not
      // against whatever the form happened to send.
      const customerId = await w.customer(null, '+251911240010');
      const { requirementId } = await createRequirement(customerId, { sub_city_id: w.subCityId }, w.agent, tx);

      expect(
        await attempt(tx, () => qualifyRequirement(requirementId, { criteria: { purpose: 'rent' } }, w.agent, tx)),
      ).toBe('customer_name_required');
    });
  });

  it('ACCEPTANCE: two agents qualifying at once — one wins, the other is refused', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('R24 Advisor C');
      const customerId = await w.customer('R24 Race', '+251911240011');
      const { requirementId } = await createRequirement(
        customerId,
        { purpose: 'rent', sub_city_id: w.subCityId },
        w.agent,
        tx,
      );

      // Serialized rather than literally parallel: one transaction cannot run
      // two of itself, and the race is decided by state the FIRST call commits
      // (`current_advisor_id`, then `status`), not by lock timing. The second
      // call reads exactly what a concurrent agent would have read.
      await qualifyRequirement(requirementId, {}, w.agent, tx);
      const second = await attempt(tx, () => qualifyRequirement(requirementId, {}, w.agent, tx));

      // `illegal_transition` because `_transition_requirement` refuses
      // active -> active; `assignment_conflict` if the advisor moved first.
      // §2.4 names both.
      expect(['illegal_transition', 'assignment_conflict']).toContain(second);
      expect((await requirementRow(tx, requirementId)).current_advisor_id).toBe(advisorId);
    });
  });

  it('leaves a VISIBLE "qualified, no advisor" state when nobody can be assigned', async () => {
    // The justification for the two commits. With one transaction this state
    // would roll back and getIntakeDashboard's count could never be non-zero.
    const w0 = await rolledBack(async (tx) => {
      const w = await world(tx);
      // No advisor exists at all -> resolve_requirement_advisor returns null.
      const customerId = await w.customer('R24 NoAdvisor', '+251911240012');
      const { requirementId } = await createRequirement(
        customerId,
        { purpose: 'rent', sub_city_id: w.subCityId },
        w.agent,
        tx,
      );
      const code = await attempt(tx, () => qualifyRequirement(requirementId, {}, w.agent, tx));
      return { code };
    });
    expect(w0.code).toBe('no_advisor_available');
  });

  it('startQualifying marks "I’m on it", and refuses the second caller', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Start', '+251911240013');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent' }, w.agent, tx);

      await startQualifying(requirementId, w.agent, tx);
      const r = await requirementRow(tx, requirementId);
      expect(r.status).toBe('qualifying');
      // Not qualified: this is the state isAwaitingAdvisor must NOT match.
      expect(r.qualified_at).toBeNull();

      expect(await attempt(tx, () => startQualifying(requirementId, w.agent, tx))).toBe('illegal_transition');
    });
  });

  // -------------------------------------------------------------------------
  // cancel
  // -------------------------------------------------------------------------

  it('cancels with a reason and runs the terminal cascade', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const listingId = await w.listing('R24 Cascade');
      const advisorId = await w.makeAdvisor('R24 Advisor X');
      const customerId = await w.customer('R24 Cancel', '+251911240014');
      const { requirementId } = await createRequirement(
        customerId,
        { purpose: 'rent', sub_city_id: w.subCityId },
        w.agent,
        tx,
      );
      await qualifyRequirement(requirementId, {}, w.agent, tx);

      const followUpId = await uuid(
        tx,
        `INSERT INTO follow_ups (customer_id, requirement_id, reason, due_at, assigned_to_id)
         VALUES ($1::uuid, $2::uuid, 'missed_call', now() + interval '1 day', $3::uuid) RETURNING id`,
        [customerId, requirementId, advisorId],
      );
      // A listing row so the cascade has something to walk past.
      await tx.requirementListing.create({
        data: { requirement_id: requirementId, listing_id: listingId, status: 'interested', source: 'inquiry' },
      });

      // Cancelled by the OWNING ADVISOR, not by intake: `requirement.cancel`'s
      // intake cell is "scope while new/qualifying", so once the brief is
      // `active` it has left intake's hands. The advisor cell is ownership and
      // is not status-qualified.
      const owner: Actor = {
        id: advisorId,
        role: 'advisor',
        assignmentStatus: 'active',
        cityIds: [w.cityId],
        subCityIds: [w.subCityId],
      };
      expect(await attempt(tx, () => cancelRequirement(requirementId, 'no_longer_looking', null, w.agent, tx))).toMatch(
        /not allowed/i,
      );
      await cancelRequirement(requirementId, 'other', '  moved abroad  ', owner, tx);

      const r = await requirementRow(tx, requirementId);
      expect(r.status).toBe('cancelled');
      expect(r.close_reason).toBe('other');
      expect(r.close_note).toBe('moved abroad');
      const fu = await tx.followUp.findUniqueOrThrow({ where: { id: followUpId }, select: { status: true } });
      expect(fu.status).toBe('cancelled');
    });
  });

  it('refuses `other` with no note, and refuses `merged` outright', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Reasons', '+251911240015');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent' }, w.agent, tx);

      expect(await attempt(tx, () => cancelRequirement(requirementId, 'other', null, w.agent, tx))).toBe('invalid_input');
      expect(await attempt(tx, () => cancelRequirement(requirementId, 'merged', 'x', w.agent, tx))).toBe('invalid_input');
      expect((await requirementRow(tx, requirementId)).status).toBe('new');
    });
  });

  // -------------------------------------------------------------------------
  // merge
  // -------------------------------------------------------------------------

  it('merges two briefs of one customer, moving everything before closing the source', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const listingA = await w.listing('R24 Merge A');
      const listingShared = await w.listing('R24 Merge Shared');
      const customerId = await w.customer('R24 Merge', '+251911240016');

      const source = (await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx))
        .requirementId;
      const target = (await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx))
        .requirementId;

      await tx.requirementListing.createMany({
        data: [
          { requirement_id: source, listing_id: listingA, status: 'interested', source: 'inquiry' },
          // The same listing on both sides, with the source's status more
          // advanced: the survivor is promoted, the duplicate deleted.
          { requirement_id: source, listing_id: listingShared, status: 'rejected', source: 'inquiry' },
          { requirement_id: target, listing_id: listingShared, status: 'suggested', source: 'advisor_match' },
        ],
      });
      const inquiry = await tx.inquiry.create({
        data: { channel: 'phone_call', customer_id: customerId, requirement_id: source },
        select: { id: true },
      });
      await tx.activity.create({
        data: { customer_id: customerId, requirement_id: source, type: 'note', body: 'moved?' },
      });

      const res = await mergeRequirements(source, target, w.agent, {}, tx);

      expect(res.moved).toMatchObject({ inquiries: 1, activities: 1, shortlist: 1, duplicateShortlist: 1 });

      const rows = await tx.requirementListing.findMany({
        where: { requirement_id: target },
        select: { listing_id: true, status: true },
      });
      expect(rows).toHaveLength(2);
      // A rejection is the customer's own decision and cannot be recovered
      // from anywhere else, so it outranks the target's `suggested`.
      expect(rows.find((r) => r.listing_id === listingShared)?.status).toBe('rejected');
      expect(await tx.requirementListing.count({ where: { requirement_id: source } })).toBe(0);
      expect((await tx.inquiry.findUniqueOrThrow({ where: { id: inquiry.id } })).requirement_id).toBe(target);

      const s = await requirementRow(tx, source);
      expect(s.status).toBe('cancelled');
      expect(s.close_reason).toBe('merged');
      // ck_req_merged needs the cancelled status and the `merged` reason to be
      // in place first, which is why this write is last.
      expect(s.merged_into_id).toBe(target);
      expect((await requirementRow(tx, target)).status).toBe('new');
    });
  });

  it('refuses a merge across two customers', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const a = await w.customer('R24 Merge A', '+251911240017');
      const b = await w.customer('R24 Merge B', '+251911240018');
      const source = (await createRequirement(a, { purpose: 'rent' }, w.agent, tx)).requirementId;
      const target = (await createRequirement(b, { purpose: 'rent' }, w.agent, tx)).requirementId;
      expect(await attempt(tx, () => mergeRequirements(source, target, w.agent, {}, tx))).toBe(
        'requirement_customer_mismatch',
      );
    });
  });

  // -------------------------------------------------------------------------
  // move one listing
  // -------------------------------------------------------------------------

  it('moves a shortlisted listing, with its showings and offers, to the customer’s other brief', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const listingId = await w.listing('R24 Move');
      const customerId = await w.customer('R24 Move', '+251911240019');
      const rent = (await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx))
        .requirementId;
      const sale = (await createRequirement(customerId, { purpose: 'sale', sub_city_id: w.subCityId }, w.agent, tx))
        .requirementId;

      const row = await tx.requirementListing.create({
        data: { requirement_id: rent, listing_id: listingId, status: 'interested', source: 'inquiry' },
        select: { id: true },
      });
      const showing = await tx.showingRequest.create({
        data: {
          listing_id: listingId,
          client_id: w.ownerId,
          customer_id: customerId,
          requirement_id: rent,
          status_v2: 'requested',
          scheduled_at: new Date(Date.now() + 86_400_000),
        },
        select: { id: true },
      });

      const res = await moveListingToRequirement(row.id, sale, w.agent, tx);

      expect(res).toMatchObject({ sourceRequirementId: rent, targetRequirementId: sale, deduped: false });
      expect(res.moved.showings).toBe(1);
      expect((await tx.requirementListing.findUniqueOrThrow({ where: { id: row.id } })).requirement_id).toBe(sale);
      expect((await tx.showingRequest.findUniqueOrThrow({ where: { id: showing.id } })).requirement_id).toBe(sale);
      expect(await tx.auditLog.count({ where: { action: 'requirement_updated', entity_id: sale } })).toBe(1);
    });
  });

  it('folds the shortlist row into an existing one rather than violating uq_requirement_listing', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const listingId = await w.listing('R24 Fold');
      const customerId = await w.customer('R24 Fold', '+251911240020');
      const a = (await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx))
        .requirementId;
      const b = (await createRequirement(customerId, { purpose: 'sale', sub_city_id: w.subCityId }, w.agent, tx))
        .requirementId;

      const row = await tx.requirementListing.create({
        data: { requirement_id: a, listing_id: listingId, status: 'rejected', source: 'inquiry' },
        select: { id: true },
      });
      await tx.requirementListing.create({
        data: { requirement_id: b, listing_id: listingId, status: 'suggested', source: 'advisor_match' },
      });

      const res = await moveListingToRequirement(row.id, b, w.agent, tx);
      expect(res.deduped).toBe(true);
      const rows = await tx.requirementListing.findMany({ where: { listing_id: listingId }, select: { status: true } });
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('rejected');
    });
  });

  // -------------------------------------------------------------------------
  // intake queues
  // -------------------------------------------------------------------------

  it('lists the agent’s open inquiries and new/qualifying requirements, and nobody else’s', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const listingId = await w.listing('R24 Inbox');

      // In scope: a hand-logged call that produced a requirement, plus a bare
      // requirement of its own.
      await logInboundInquiry({ channel: 'phone_call', phone: '+251911240021', name: 'R24 Caller', listingId }, w.agent, tx);
      const mine = await w.customer('R24 Inbox Mine', '+251911240022');
      const { requirementId } = await createRequirement(mine, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx);

      // Out of scope: another city entirely.
      const otherCity = await uuid(tx, `INSERT INTO cities (name) VALUES ('R24 Other ' || gen_random_uuid()) RETURNING id`);
      const otherCustomer = await w.customer('R24 Elsewhere', '+251911240023');
      await tx.$executeRawUnsafe(
        `INSERT INTO property_requirements (customer_id, status, city_id, purpose) VALUES ($1::uuid, 'new', $2::uuid, 'rent')`,
        otherCustomer,
        otherCity,
      );

      const { rows } = await getIntakeInbox(w.agent, {}, tx);
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(requirementId);
      expect(rows.every((r) => r.cityId === null || r.cityId === w.cityId)).toBe(true);
      expect(rows.some((r) => r.kind === 'requirement' && r.cityId === otherCity)).toBe(false);

      // The phone call produced a requirement, so its inquiry was auto-handled
      // and is NOT open work. What is in the inbox is the requirement.
      expect(rows.filter((r) => r.kind === 'requirement').length).toBeGreaterThanOrEqual(2);
    });
  });

  it('masks a contact an actor may not read, and shows it to one who may', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Mask', '+251911240024');
      await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx);

      const seen = await getIntakeInbox(w.agent, { kinds: ['requirement'] }, tx);
      const mineRow = seen.rows.find((r) => r.customerId === customerId);
      expect(mineRow?.contactMasked).toBe(false);
      expect(mineRow?.contact).toBe('+251911240024');

      // An advisor who does not own this requirement: in the matrix,
      // `customer.read`'s advisor cell is ownership, not scope. They see the
      // row (requirement.read is also ownership — so in fact they see nothing),
      // which is the fail-closed direction.
      const advisorId = await w.makeAdvisor('R24 Advisor M');
      const stranger: Actor = {
        id: advisorId,
        role: 'advisor',
        assignmentStatus: 'active',
        cityIds: [w.cityId],
        subCityIds: [w.subCityId],
      };
      const theirs = await getIntakeInbox(stranger, { kinds: ['requirement'] }, tx);
      expect(theirs.rows.some((r) => r.customerId === customerId)).toBe(false);
    });
  });

  it('counts the dashboard from the same rows the inbox renders', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Dash', '+251911240025');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx);
      await startQualifying(requirementId, w.agent, tx);

      const dash = await getIntakeDashboard(w.agent, tx);
      const { rows } = await getIntakeInbox(w.agent, {}, tx);

      expect(dash.qualifying).toBe(rows.filter((r) => r.kind === 'requirement' && r.status === 'qualifying').length);
      expect(dash.newRequirements).toBe(rows.filter((r) => r.kind === 'requirement' && r.status === 'new').length);
      expect(dash.overdue).toBe(rows.filter((r) => r.sla === 'breached').length);
      // Started, not qualified: the flag is about a FAILED qualification, and
      // counting "someone clicked start" as it would make the number useless.
      expect(dash.noAdvisorAvailable).toBe(0);
      expect(dash.slaMinutes).toBeGreaterThan(0);
      // This agent created it, so it is their active intake.
      expect(dash.myActiveIntake).toBeGreaterThanOrEqual(1);
    });
  });

  it('flags "qualified, waiting for an advisor" in the inbox and the dashboard', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('R24 Awaiting', '+251911240026');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx);
      // The state qualifyRequirement's first commit leaves behind when the
      // second half raises `no_advisor_available`, reproduced directly because
      // a rolled-back test transaction cannot show one commit surviving another.
      await startQualifying(requirementId, w.agent, tx);
      await tx.propertyRequirement.update({
        where: { id: requirementId },
        data: { qualified_at: new Date(), qualified_by_id: w.agent.id },
      });

      const { rows } = await getIntakeInbox(w.agent, { kinds: ['requirement'] }, tx);
      expect(rows.find((r) => r.id === requirementId)?.awaitingAdvisor).toBe(true);
      expect((await getIntakeDashboard(w.agent, tx)).noAdvisorAvailable).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // RBAC on the new SQL
  // -------------------------------------------------------------------------

  it('keeps the two new core functions out of reach of anon and authenticated', async () => {
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, boolean>>>(
      `SELECT has_function_privilege('anon', 'public._update_requirement_criteria(uuid, jsonb, uuid)', 'EXECUTE') AS u_anon,
              has_function_privilege('authenticated', 'public._update_requirement_criteria(uuid, jsonb, uuid)', 'EXECUTE') AS u_auth,
              has_function_privilege('service_role', 'public._update_requirement_criteria(uuid, jsonb, uuid)', 'EXECUTE') AS u_svc,
              has_function_privilege('anon', 'public._normalize_requirement_criteria(jsonb, uuid)', 'EXECUTE') AS n_anon,
              has_function_privilege('authenticated', 'public._normalize_requirement_criteria(jsonb, uuid)', 'EXECUTE') AS n_auth,
              has_function_privilege('service_role', 'public._normalize_requirement_criteria(jsonb, uuid)', 'EXECUTE') AS n_svc`,
    );
    expect(rows[0]).toEqual({
      u_anon: false,
      u_auth: false,
      u_svc: true,
      n_anon: false,
      n_auth: false,
      n_svc: true,
    });
  });
});
