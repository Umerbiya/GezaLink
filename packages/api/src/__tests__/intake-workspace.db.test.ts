/**
 * Phase 3.2 against a real database: the three reads the intake screens render
 * from, and the one picker they needed that Phase 2.5 did not provide.
 *
 * What is worth asserting here and nowhere else:
 *
 * - **`getInquiryDetail` asks the question `linkInquiry` asks.** A screen that
 *   renders must be a screen whose buttons work, so an inquiry outside the
 *   agent's cities is refused, not half-rendered; a handled inquiry is still
 *   readable (an old notification link must explain itself).
 * - **`getRequirementDetail`'s `can` flags are the matrix's answer for THIS row.**
 *   Intake may qualify while `new`/`qualifying` and not once an advisor owns it;
 *   the screen renders from these flags rather than from the role, so a button
 *   appears exactly when the action will be accepted.
 * - **`listAssignmentCandidates` exists because `listCandidateAdvisors` cannot
 *   serve intake.** The latter is gated on `requirement.reassign`, whose intake
 *   cell needs a *blocked* current advisor — a requirement being qualified has
 *   no advisor at all. The first case below pins that refusal, because the day
 *   someone "simplifies" the two pickers into one, qualifying breaks for the
 *   very role it was built for.
 * - **The inbox flags a qualified-but-unassigned brief** and links requirement
 *   rows to the workspace route, not to a route that does not exist.
 *
 * Each case runs in a transaction that is always rolled back.
 */

import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';
import { isDomainError } from '../domain/errors';
import { isPermissionDenied } from '../domain/permissions';
import type { Actor } from '../domain/permissions';
import type { Db } from '../domain/customers';
import { createRequirement, getRequirementDetail, qualifyRequirement } from '../domain/requirements';
import { getInquiryDetail } from '../domain/inquiries';
import { listAssignmentCandidates, listCandidateAdvisors } from '../domain/assignment';
import { getIntakeInbox, listIntakeSubCities } from '../domain/intake-queues';

const hasDatabase = Boolean(process.env.DATABASE_URL);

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
  const name = `sp_i32_${++sp}`;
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
  const cityId = await uuid(tx, `INSERT INTO cities (name) VALUES ('I32 City ' || gen_random_uuid()) RETURNING id`);
  const subCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'I32 Sub') RETURNING id`, [cityId]);
  const otherSubCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'I32 Sub B') RETURNING id`, [cityId]);
  await tx.$executeRawUnsafe(`UPDATE cities SET is_active = false WHERE id <> $1::uuid`, cityId);

  const ownerId = await uuid(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'I32 Owner', 'tenant') RETURNING id`,
  );
  const agentId = await uuid(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'I32 Agent', 'intake_agent') RETURNING id`,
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


describe.skipIf(!hasDatabase)('Phase 3.2 intake reads against the database', () => {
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

  const stranger = (w: { agentId: string }): Actor => ({
    id: w.agentId,
    role: 'intake_agent',
    assignmentStatus: 'active',
    cityIds: ['00000000-0000-4000-8000-000000000000'],
  });

  /** An open guest dial tap about a listing, with a contact. */
  async function openInquiry(tx: Db, listingId: string, contact: string | null = '+251911320001') {
    return uuid(
      tx,
      `INSERT INTO inquiries (channel, listing_id, contact_value, message, expires_at)
       VALUES ('contact_property', $1::uuid, $2, 'Is it still free?', now() + interval '2 hours') RETURNING id`,
      [listingId, contact],
    );
  }

  // -------------------------------------------------------------------------
  // getInquiryDetail
  // -------------------------------------------------------------------------

  it('getInquiryDetail returns the listing card, the contact and an SLA for an open inquiry', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const listingId = await w.listing('I32 Bole Flat');
      const inquiryId = await openInquiry(tx, listingId);

      const d = await getInquiryDetail(inquiryId, w.agent, tx);

      expect(d.channel).toBe('contact_property');
      expect(d.handled).toBeNull();
      expect(d.contact).toBe('+251911320001');
      expect(d.message).toBe('Is it still free?');
      expect(d.listing?.title).toBe('I32 Bole Flat');
      expect(d.listing?.purpose).toBe('rent');
      expect(d.listing?.subCityId).toBe(w.subCityId);
      expect(d.listing?.isHighValue).toBe(true);
      expect(d.sla).toBe('normal');
      expect(d.customer).toBeNull();
      // Never the raw device id or an IP.
      expect(JSON.stringify(d)).not.toMatch(/"ip"|device_id/);
    });
  });

  it('getInquiryDetail refuses an agent outside the listing’s city, and reads a handled inquiry', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const listingId = await w.listing('I32 Guarded');
      const inquiryId = await openInquiry(tx, listingId);

      expect(await attempt(tx, () => getInquiryDetail(inquiryId, stranger(w), tx))).toMatch(/not allowed/i);

      await tx.inquiry.update({
        where: { id: inquiryId },
        data: { handled_at: new Date(), handled_by_id: w.agentId, outcome: 'unreachable', outcome_note: 'No answer x3' },
      });
      const d = await getInquiryDetail(inquiryId, w.agent, tx);
      expect(d.handled?.outcome).toBe('unreachable');
      expect(d.handled?.note).toBe('No answer x3');
      expect(d.handled?.byName).toBe('I32 Agent');
    });
  });

  it('getInquiryDetail is refused to an advisor — inquiries are intake’s', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('I32 Advisor Peeker');
      const advisor: Actor = { id: advisorId, role: 'advisor', assignmentStatus: 'active', cityIds: [w.cityId], subCityIds: [w.subCityId] };
      const inquiryId = await openInquiry(tx, await w.listing('I32 Not Yours'));
      expect(await attempt(tx, () => getInquiryDetail(inquiryId, advisor, tx))).toMatch(/not allowed/i);
    });
  });

  // -------------------------------------------------------------------------
  // getRequirementDetail
  // -------------------------------------------------------------------------

  it('getRequirementDetail: intake can qualify a `new` brief, sees the number, and not an advisor’s active one', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('I32 Advisor Owner');
      const customerId = await w.customer('I32 Customer', '+251911320002');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId, budget_max: 25000 }, w.agent, tx);

      const before = await getRequirementDetail(requirementId, w.agent, tx);
      expect(before.status).toBe('new');
      expect(before.can.qualify).toBe(true);
      expect(before.can.updateCriteria).toBe(true);
      expect(before.can.assign).toBe(true);
      expect(before.customer.contacts[0]).toMatchObject({ value: '+251911320002', masked: false });
      expect(before.criteria.budgetMax).toBe('25000');
      expect(before.criteria.subCity).toBe('I32 Sub');
      expect(before.awaitingAdvisor).toBe(false);

      await qualifyRequirement(requirementId, { advisorId }, w.agent, tx);

      const after = await getRequirementDetail(requirementId, w.agent, tx);
      expect(after.status).toBe('active');
      expect(after.currentAdvisor?.id).toBe(advisorId);
      // It has left intake's hands: the buttons go with it.
      expect(after.can.qualify).toBe(false);
      expect(after.can.updateCriteria).toBe(false);

      // …and is the owning advisor's.
      const advisor: Actor = { id: advisorId, role: 'advisor', assignmentStatus: 'active', cityIds: [w.cityId], subCityIds: [w.subCityId] };
      const theirs = await getRequirementDetail(requirementId, advisor, tx);
      expect(theirs.can.updateCriteria).toBe(true);
      expect(theirs.can.qualify).toBe(false);
    });
  });

  it('getRequirementDetail refuses an agent outside the city and an advisor who does not own it', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const otherAdvisorId = await w.makeAdvisor('I32 Advisor Other');
      const customerId = await w.customer('I32 Private', '+251911320003');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx);
      const other: Actor = { id: otherAdvisorId, role: 'advisor', assignmentStatus: 'active', cityIds: [w.cityId], subCityIds: [w.subCityId] };

      expect(await attempt(tx, () => getRequirementDetail(requirementId, stranger(w), tx))).toMatch(/not allowed/i);
      expect(await attempt(tx, () => getRequirementDetail(requirementId, other, tx))).toMatch(/not allowed/i);
    });
  });

  // -------------------------------------------------------------------------
  // listAssignmentCandidates
  // -------------------------------------------------------------------------

  it('listAssignmentCandidates serves intake on a brief with no advisor; listCandidateAdvisors does not', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('I32 Advisor Candidate');
      const customerId = await w.customer('I32 To Assign', '+251911320004');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx);

      // The reason the new picker exists.
      expect(await attempt(tx, () => listCandidateAdvisors(requirementId, w.agent, tx))).toMatch(/not allowed/i);

      const { candidates, suggestedAdvisorId } = await listAssignmentCandidates(requirementId, w.agent, tx);
      expect(candidates.map((c) => c.id)).toContain(advisorId);
      // The suggestion is the resolver's, which is what `qualifyRequirement`
      // assigns when nobody is named.
      expect(suggestedAdvisorId).toBe(advisorId);
      expect(candidates.find((c) => c.id === advisorId)?.fullName).toBe('I32 Advisor Candidate');
    });
  });

  it('listAssignmentCandidates is refused to an advisor and an out-of-city agent', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const advisorId = await w.makeAdvisor('I32 Advisor Nosy');
      const customerId = await w.customer('I32 Scoped', '+251911320005');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx);
      const advisor: Actor = { id: advisorId, role: 'advisor', assignmentStatus: 'active', cityIds: [w.cityId], subCityIds: [w.subCityId] };

      expect(await attempt(tx, () => listAssignmentCandidates(requirementId, advisor, tx))).toMatch(/not allowed/i);
      expect(await attempt(tx, () => listAssignmentCandidates(requirementId, stranger(w), tx))).toMatch(/not allowed/i);
    });
  });

  // -------------------------------------------------------------------------
  // The inbox
  // -------------------------------------------------------------------------

  it('the inbox links requirement rows to the workspace and flags a qualified brief nobody could take', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const customerId = await w.customer('I32 Waiting', '+251911320006');
      const { requirementId } = await createRequirement(customerId, { purpose: 'rent', sub_city_id: w.subCityId }, w.agent, tx);

      // No advisor exists in this world, so the handover half cannot succeed. The
      // first half has persisted in the same transaction, which is what leaves
      // the requirement visible as "qualified, waiting".
      let code = '__no_error__';
      try {
        await qualifyRequirement(requirementId, {}, w.agent, tx);
      } catch (e) {
        code = isDomainError(e) ? e.code : extractPgMessage(e);
      }
      expect(code).toBe('no_advisor_available');

      const all = await getIntakeInbox(w.agent, { kinds: ['requirement'] }, tx);
      const row = all.rows.find((r) => r.id === requirementId);
      expect(row?.href).toBe(`/admin/requirements/${requirementId}`);
      expect(row?.awaitingAdvisor).toBe(true);

      const flagged = await getIntakeInbox(w.agent, { awaitingAdvisor: true }, tx);
      expect(flagged.rows.map((r) => r.id)).toContain(requirementId);
      const statusFiltered = await getIntakeInbox(w.agent, { requirementStatuses: ['new'] }, tx);
      expect(statusFiltered.rows.map((r) => r.id)).not.toContain(requirementId);
    });
  });

  it('listIntakeSubCities offers an intake agent only their own city’s sub-cities', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const mine = await listIntakeSubCities(w.agent, tx);
      expect(mine.map((s) => s.id).sort()).toEqual([w.subCityId, w.otherSubCityId].sort());
      const none = await listIntakeSubCities(stranger(w), tx);
      expect(none).toEqual([]);
    });
  });
});
