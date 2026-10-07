/**
 * Phase 3.4's backend additions against the real schema: Pause / Resume, the
 * per-requirement follow-up read, the advisor-history read, the lister's number on
 * the shortlist, and the extra `can` flags the workspace renders buttons from.
 *
 * Every case runs inside ONE Prisma transaction that is rolled back. Skips
 * without `DATABASE_URL`; `verify-phase3.sh` runs it with the replica attached.
 */

import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';
import { isDomainError } from '../domain/errors';
import { isPermissionDenied, type Actor } from '../domain/permissions';
import type { Db } from '../domain/customers';
import {
  createRequirement, getRequirementDetail, pauseRequirement, qualifyRequirement, resumeRequirement,
} from '../domain/requirements';
import { getAdvisorHistory, reassignRequirement } from '../domain/assignment';
import { getRequirementFollowUps, scheduleFollowUp } from '../domain/follow-ups';
import { getShortlist, suggestListing } from '../domain/shortlist';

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

let sp = 0;
/** The code a caller sees: a DomainError code, `FORBIDDEN` for the matrix, or the bare SQL message. */
async function attempt(tx: Db, fn: () => Promise<unknown>): Promise<string> {
  const name = `sp_ws_${++sp}`;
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
  const cityId = await uuid(tx, `INSERT INTO cities (name) VALUES ('WS City ' || gen_random_uuid()) RETURNING id`);
  const subCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'WS Sub') RETURNING id`, [cityId]);
  const subCityBId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'WS Sub B') RETURNING id`, [cityId]);
  await tx.$executeRawUnsafe(`UPDATE cities SET is_active = false WHERE id <> $1::uuid`, cityId);

  const farCityId = await uuid(tx, `INSERT INTO cities (name, is_active) VALUES ('WS Far ' || gen_random_uuid(), false) RETURNING id`);
  const farSubCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'WS Far Sub') RETURNING id`, [farCityId]);

  const ownerId = await uuid(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'WS Owner', 'tenant') RETURNING id`,
  );
  const agentId = await uuid(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'WS Agent', 'intake_agent') RETURNING id`,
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
    const customerId = await customer('WS Customer ' + phone.slice(-4), phone);
    const { requirementId } = await createRequirement(customerId, { sub_city_id: subCityId }, agent, tx);
    await qualifyRequirement(requirementId, { criteria: { purpose: 'rent', ...criteria } }, agent, tx);
    return { requirementId, customerId };
  };

  return {
    cityId, subCityId, subCityBId, farCityId, farSubCityId, ownerId, agentId, agent, superAdmin,
    makeAdvisor, advisorActor, listing, customer, activeRequirement,
  };
}


describe.skipIf(!hasDatabase)('Phase 3.4 — workspace reads (database)', () => {
  beforeAll(async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(`SELECT to_regproc('${PHASE_2_5.fn}') IS NOT NULL AS ok`);
    if (!rows[0]?.ok) throw new Error(`DATABASE_URL has no ${PHASE_2_5.fn}: apply migration ${PHASE_2_5.migration} first.`);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('pause and resume: the owning advisor only, and only from the right status', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('WS Owner');
      const owner = w.advisorActor(advisorId);
      const { requirementId } = await w.activeRequirement('+251911340001');

      // Intake has no pause cell; the matrix refuses before the SQL is reached.
      expect(await attempt(tx, () => pauseRequirement(requirementId, w.agent, tx))).toBe('FORBIDDEN');

      await pauseRequirement(requirementId, owner, tx);
      expect((await tx.propertyRequirement.findUniqueOrThrow({ where: { id: requirementId }, select: { status: true } })).status).toBe('paused');

      // Pausing twice is an illegal transition, not a silent no-op.
      expect(await attempt(tx, () => pauseRequirement(requirementId, owner, tx))).toBe('illegal_transition');

      await resumeRequirement(requirementId, owner, tx);
      expect((await tx.propertyRequirement.findUniqueOrThrow({ where: { id: requirementId }, select: { status: true } })).status).toBe('active');
      expect(await attempt(tx, () => resumeRequirement(requirementId, owner, tx))).toBe('illegal_transition');
    });
  });

  it('getRequirementDetail.can follows the matrix for this viewer on this row', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('WS Owner');
      const owner = w.advisorActor(advisorId);
      const { requirementId } = await w.activeRequirement('+251911340002');

      const mine = await getRequirementDetail(requirementId, owner, tx);
      expect(mine.can).toMatchObject({ pause: true, resume: false, bookShowing: true, draftOffer: true, shortlist: true, reassign: false });

      const admin = await getRequirementDetail(requirementId, w.superAdmin, tx);
      // super_admin holds a pause cell (the matrix's YES column) but not the advisor-only drafting one.
      expect(admin.can).toMatchObject({ reassign: true, pause: true, draftOffer: false });

      await pauseRequirement(requirementId, owner, tx);
      const paused = await getRequirementDetail(requirementId, owner, tx);
      expect(paused.can).toMatchObject({ pause: false, resume: true });
    });
  });

  it('getRequirementFollowUps lists this requirement’s follow-ups for those who may read it, open first', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('WS Owner');
      const owner = w.advisorActor(advisorId);
      const { requirementId } = await w.activeRequirement('+251911340003');
      // Made after the brief is assigned, so the resolver cannot have picked them.
      const stranger = w.advisorActor(await w.makeAdvisor('WS Stranger'));

      const row = await scheduleFollowUp(
        { requirementId, reason: 'customer_requested', dueAt: new Date(Date.now() + 3_600_000) }, owner, tx,
      );
      const list = await getRequirementFollowUps(requirementId, owner, tx);
      expect(list.map((r) => r.id)).toEqual([row.id]);
      expect(list[0].status).toBe('scheduled');

      expect(await attempt(tx, () => getRequirementFollowUps(requirementId, stranger, tx))).toBe('FORBIDDEN');
    });
  });

  it('getAdvisorHistory records the first assignment and each reassignment', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const first = await w.makeAdvisor('WS First');
      const second = await w.makeAdvisor('WS Second');
      const { requirementId } = await w.activeRequirement('+251911340004');
      const current = (await tx.propertyRequirement.findUniqueOrThrow({ where: { id: requirementId }, select: { current_advisor_id: true } })).current_advisor_id!;
      expect([first, second]).toContain(current);
      const other = current === first ? second : first;

      await reassignRequirement(requirementId, other, 'workload', w.superAdmin, { expectedCurrent: current }, tx);

      const history = await getAdvisorHistory(requirementId, w.superAdmin, tx);
      // Both events share this transaction's `now()`, so their order is a tie here;
      // across real transactions the read is newest first.
      expect(history.map((h) => h.reason).sort()).toEqual(['initial_assignment', 'manual_reassignment']);
      const moved = history.find((h) => h.reason === 'manual_reassignment')!;
      expect(moved.to?.id).toBe(other);
      expect(moved.from?.id).toBe(current);
      expect(moved.note).toBe('workload');
    });
  });

  it('getShortlist carries the lister’s name and number, and the sub-city', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      await w.makeAdvisor('WS Owner');
      await tx.$executeRawUnsafe(`UPDATE profiles SET phone_number = '+251911340099', full_name = 'WS Lister' WHERE id = $1::uuid`, w.ownerId);
      const { requirementId } = await w.activeRequirement('+251911340005');
      const listingId = await w.listing('WS Flat', { bedrooms: 2 });

      await suggestListing(requirementId, listingId, null, w.superAdmin, tx).catch(() => undefined);
      const rows = await getShortlist(requirementId, w.superAdmin, tx);
      const row = rows.find((r) => r.listingId === listingId);
      // `suggestListing` is the advisor's call; if the matrix refused super_admin the
      // shortlist is empty and the assertion below would be vacuous, so seed directly.
      if (!row) {
        await tx.$executeRawUnsafe(
          `INSERT INTO requirement_listings (requirement_id, listing_id, status, source) VALUES ($1::uuid, $2::uuid, 'suggested', 'advisor_match')`,
          requirementId, listingId,
        );
      }
      const after = (await getShortlist(requirementId, w.superAdmin, tx)).find((r) => r.listingId === listingId)!;
      expect(after.lister).toEqual({ name: 'WS Lister', phone: '+251911340099' });
      expect(after.subCity).toBe('WS Sub');
    });
  });
});
