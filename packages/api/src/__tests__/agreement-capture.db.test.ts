/**
 * Phase 3.5's backend additions against the real schema: the Agreement workspace
 * (who is offered which capture step), the custodian's "My Agreement Forms", the
 * close page's candidates, and the showing workspace the field screen renders from.
 *
 * What is under test is that the *screens' gates* agree with the SQL's
 * (`_agreement_capturers`, `_require_agreement_capturer`, `_designated_closer`) on a
 * real offer: the same people are offered the same steps, a step is offered only when
 * the status makes it next, and nobody outside the deal can read it. The SQL's own
 * enforcement is `agreement-authority.db.test.ts`.
 *
 * Every case runs inside ONE Prisma transaction that is rolled back. Skips without
 * `DATABASE_URL`; `verify-phase3.sh` runs it with the replica attached.
 *
 * `field` on a showing workspace comes from `get_broker_showing`, which `callRpcAs`
 * runs on its own connection and so cannot see a rolled-back fixture; that field is
 * covered by the executor suite against committed data, not here.
 */

import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';
import { isDomainError } from '../domain/errors';
import { isPermissionDenied, type Actor } from '../domain/permissions';
import type { Db } from '../domain/customers';
import { getAgreementWorkspace, getCloseCandidates, getMyAgreementForms } from '../domain/agreement-capture';
import { getShowingWorkspace } from '../domain/showings';

const hasDatabase = Boolean(process.env.DATABASE_URL);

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
async function attempt(tx: Db, fn: () => Promise<unknown>): Promise<string> {
  const name = `sp_ac_${++sp}`;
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

async function uuid(tx: Db, sql: string, params: unknown[] = []): Promise<string> {
  const rows = await tx.$queryRawUnsafe<Array<{ id: string }>>(sql, ...params);
  if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}: ${sql}`);
  return rows[0].id;
}

/**
 * One city and sub-city; an advisor who owns the requirement and ran the showing; a
 * SubCity Admin (the cascade's closer for this owner-listed listing); an unrelated
 * advisor; an intake agent; a super_admin; an accepted offer with a completed showing.
 */
async function world(tx: Db) {
  const cityId = await uuid(tx, `INSERT INTO cities (name) VALUES ('AC City ' || gen_random_uuid()) RETURNING id`);
  const subCityId = await uuid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'AC Sub') RETURNING id`, [cityId]);

  const profile = (name: string, role: string) =>
    uuid(
      tx,
      `INSERT INTO profiles (id, full_name, role, assignment_status)
       VALUES (gen_random_uuid(), $1, $2::"UserRole", 'active') RETURNING id`,
      [name, role],
    );

  const ownerId = await profile('AC Owner', 'tenant');
  const advisorId = await profile('AC Advisor', 'advisor');
  await tx.$executeRawUnsafe(
    `INSERT INTO advisor_profiles (id, assigned_sub_city_id, assignment_status) VALUES ($1::uuid, $2::uuid, 'active')`,
    advisorId, subCityId,
  );
  const otherAdvisorId = await profile('AC Other Advisor', 'advisor');
  await tx.$executeRawUnsafe(
    `INSERT INTO advisor_profiles (id, assigned_sub_city_id, assignment_status) VALUES ($1::uuid, $2::uuid, 'active')`,
    otherAdvisorId, subCityId,
  );
  const subAdminId = await profile('AC SubCity Admin', 'subcity_admin');
  await tx.$executeRawUnsafe(
    `INSERT INTO subcity_admin_profiles (id, assigned_sub_city_id, assignment_status) VALUES ($1::uuid, $2::uuid, 'active')`,
    subAdminId, subCityId,
  );
  const intakeId = await profile('AC Intake', 'intake_agent');
  const superId = await profile('AC Super', 'super_admin');

  const listingId = await uuid(
    tx,
    `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id, status, is_public, updated_at)
     VALUES ('AC Listing', 25000, 'apartment', 'rent', $1::uuid, 'owner_self_listed', $2::uuid, 'under_offer', true, now())
     RETURNING id`,
    [subCityId, ownerId],
  );
  const customerId = await uuid(tx, `INSERT INTO customers (full_name) VALUES ('AC Customer') RETURNING id`);
  const requirementId = await uuid(
    tx,
    `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'active', 'rent', $4::uuid) RETURNING id`,
    [customerId, cityId, subCityId, advisorId],
  );
  const offerId = await uuid(
    tx,
    `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
     VALUES ($1::uuid, 1, current_date, 25000, 25000, $2::uuid, $3::uuid, 'accepted') RETURNING id`,
    [listingId, customerId, requirementId],
  );
  const showingId = await uuid(
    tx,
    `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, scheduled_at)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'confirmed', $4::uuid, now() + interval '1 day') RETURNING id`,
    [listingId, customerId, requirementId, advisorId],
  );
  await tx.$executeRawUnsafe(`SELECT _transition_showing($1::uuid, 'in_progress', $2::uuid)`, showingId, advisorId);
  await tx.$executeRawUnsafe(`SELECT _transition_showing($1::uuid, 'completed', $2::uuid)`, showingId, advisorId);

  const batchId = await uuid(
    tx,
    `INSERT INTO agreement_code_batches (city_id, prefix, quantity, issued_by_id) VALUES ($1::uuid, 'AC', 10, $2::uuid) RETURNING id`,
    [cityId, superId],
  );

  const agreement = (status: string, filledBy: string = advisorId) =>
    uuid(
      tx,
      `INSERT INTO agreements (listing_id, offer_id, status, filled_by_id, owner_name, tenant_name, updated_at)
       VALUES ($1::uuid, $2::uuid, $3::"AgreementStatus", $4::uuid, 'AC Owner', 'AC Customer', now()) RETURNING id`,
      [listingId, offerId, status, filledBy],
    );

  let serialSeq = 0;
  const code = async (allocatedTo: string, status = 'allocated_to_actor', agreementId: string | null = null) => {
    const serial = `AC-${Date.now()}-${++serialSeq}`;
    await tx.$executeRawUnsafe(
      `INSERT INTO agreement_codes (batch_id, serial_number, status, allocated_to_id, allocated_at, agreement_id, bound_at)
       VALUES ($1::uuid, $2, $3::"AgreementCodeStatus", $4::uuid, now(), $5::uuid, CASE WHEN $5::uuid IS NOT NULL THEN now() END)`,
      batchId, serial, status, allocatedTo, agreementId,
    );
    return serial;
  };

  const advisor: Actor = { id: advisorId, role: 'advisor', assignmentStatus: 'active', cityIds: [cityId], subCityIds: [subCityId] };
  const otherAdvisor: Actor = { id: otherAdvisorId, role: 'advisor', assignmentStatus: 'active', cityIds: [cityId], subCityIds: [subCityId] };
  const subAdmin: Actor = { id: subAdminId, role: 'subcity_admin', assignmentStatus: 'active', cityIds: [cityId], subCityIds: [subCityId] };
  const intake: Actor = { id: intakeId, role: 'intake_agent', assignmentStatus: 'active', cityIds: [cityId] };
  const superAdmin: Actor = { id: superId, role: 'super_admin', assignmentStatus: 'active' };

  return {
    cityId, subCityId, listingId, offerId, requirementId, showingId, advisorId, subAdminId,
    advisor, otherAdvisor, subAdmin, intake, superAdmin, agreement, code,
  };
}

const NONE = { create: false, edit: false, tenantSign: false, ownerSign: false, photo: false };

describe.skipIf(!hasDatabase)('Phase 3.5 — agreement capture and close reads (database)', () => {
  beforeAll(async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(
      `SELECT to_regproc('public._agreement_capturers') IS NOT NULL AS ok`,
    );
    if (!rows[0]?.ok) throw new Error('DATABASE_URL has no public._agreement_capturers: apply the Phase 1.7 migrations first.');
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('before an agreement exists, the advisor and the closer may start one — and nobody else is offered anything', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);

      const advisor = await getAgreementWorkspace({ offerId: w.offerId }, w.advisor, tx);
      expect(advisor.capturable).toBe(true);
      expect(advisor.agreement).toBeNull();
      expect(advisor.access).toEqual({ ...NONE, create: true });
      expect(advisor.viewerIsCloser).toBe(false); // an advisor never closes

      const closer = await getAgreementWorkspace({ offerId: w.offerId }, w.subAdmin, tx);
      expect(closer.access).toEqual({ ...NONE, create: true });
      expect(closer.viewerIsCloser).toBe(true);

      // super_admin may read the offer but is never a capturer (NEVER in the matrix).
      const sup = await getAgreementWorkspace({ offerId: w.offerId }, w.superAdmin, tx);
      expect(sup.access).toEqual(NONE);
      expect(sup.viewerIsCloser).toBe(false);

      // An advisor who does not own the requirement, and is not a capturer, cannot even see it.
      expect(await attempt(tx, () => getAgreementWorkspace({ offerId: w.offerId }, w.otherAdvisor, tx))).toBe('offer_not_found');
    });
  });

  it('each step is offered only to the right person, and only when the status makes it next', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);

      // filled: the capturer who owns the record edits and takes the tenant's signature; the closer does neither.
      await w.agreement('filled');
      let advisor = await getAgreementWorkspace({ offerId: w.offerId }, w.advisor, tx);
      expect(advisor.access).toEqual({ ...NONE, edit: true, tenantSign: true });
      let closer = await getAgreementWorkspace({ offerId: w.offerId }, w.subAdmin, tx);
      expect(closer.access).toEqual(NONE);

      // tenant_signed: details lock; the owner's signature is the capturer's or the closer's.
      await tx.$executeRawUnsafe(`UPDATE agreements SET status = 'tenant_signed' WHERE offer_id = $1::uuid`, w.offerId);
      advisor = await getAgreementWorkspace({ offerId: w.offerId }, w.advisor, tx);
      expect(advisor.access).toEqual({ ...NONE, ownerSign: true });
      closer = await getAgreementWorkspace({ offerId: w.offerId }, w.subAdmin, tx);
      expect(closer.access).toEqual({ ...NONE, ownerSign: true });

      // owner_signed: the photo + code binding, same two people.
      await tx.$executeRawUnsafe(`UPDATE agreements SET status = 'owner_signed' WHERE offer_id = $1::uuid`, w.offerId);
      advisor = await getAgreementWorkspace({ offerId: w.offerId }, w.advisor, tx);
      expect(advisor.access).toEqual({ ...NONE, photo: true });
      closer = await getAgreementWorkspace({ offerId: w.offerId }, w.subAdmin, tx);
      expect(closer.access).toEqual({ ...NONE, photo: true });

      // photo_uploaded: capture is over for everyone.
      await tx.$executeRawUnsafe(`UPDATE agreements SET status = 'photo_uploaded' WHERE offer_id = $1::uuid`, w.offerId);
      expect((await getAgreementWorkspace({ offerId: w.offerId }, w.advisor, tx)).access).toEqual(NONE);
      expect((await getAgreementWorkspace({ offerId: w.offerId }, w.subAdmin, tx)).access).toEqual(NONE);
    });
  });

  it('an agreement id resolves to its offer; a backup offer is read-only for everyone', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const agreementId = await w.agreement('draft');

      const byAgreement = await getAgreementWorkspace({ agreementId }, w.advisor, tx);
      expect(byAgreement.offer.id).toBe(w.offerId);
      expect(byAgreement.agreement?.id).toBe(agreementId);
      expect(byAgreement.access).toEqual({ ...NONE, edit: true });

      expect(await attempt(tx, () => getAgreementWorkspace({ agreementId: '00000000-0000-0000-0000-000000000000' }, w.advisor, tx))).toBe('agreement_not_found');

      // A competing offer holds the reserve: this one is a backup, so nothing is capturable.
      await tx.$executeRawUnsafe(`UPDATE offers SET backup_queued_at = now() WHERE id = $1::uuid`, w.offerId);
      const backup = await getAgreementWorkspace({ offerId: w.offerId }, w.advisor, tx);
      expect(backup.capturable).toBe(false);
      expect(backup.access).toEqual(NONE);
    });
  });

  it('the workspace lists only the codes the viewer holds that are free to put on a form', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const mine = await w.code(w.advisorId);
      await w.code(w.advisorId, 'bound_to_agreement', await w.agreement('photo_uploaded'));
      await w.code(w.subAdminId);

      const ws = await getAgreementWorkspace({ offerId: w.offerId }, w.advisor, tx);
      expect(ws.myFreeCodes.map((c) => c.serial)).toEqual([mine]);
    });
  });

  it("My Agreement Forms: the custodian's own codes by lifecycle stage; intake holds none", async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);
      const agreementId = await w.agreement('photo_uploaded');
      await w.code(w.advisorId);
      await w.code(w.advisorId);
      const bound = await w.code(w.advisorId, 'bound_to_agreement', agreementId);
      await w.code(w.subAdminId); // someone else's

      const forms = await getMyAgreementForms(w.advisor, tx);
      expect(forms.counts).toEqual({ allocated: 2, bound: 1, consumed: 0 });
      expect(forms.rows).toHaveLength(3);
      const row = forms.rows.find((r) => r.serial === bound);
      expect(row?.agreement).toMatchObject({ id: agreementId, status: 'photo_uploaded', listingTitle: 'AC Listing', customerName: 'AC Customer' });

      expect(await attempt(tx, () => getMyAgreementForms(w.intake, tx))).toBe('FORBIDDEN');
    });
  });

  it('close candidates: the closer sees the evidence; an advisor is refused', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);

      // No agreement yet: listed, not ready.
      let res = await getCloseCandidates(w.listingId, w.subAdmin, tx);
      expect(res.viewerIsCloser).toBe(true);
      expect(res.designatedCloser?.id).toBe(w.subAdminId);
      expect(res.candidates).toHaveLength(1);
      expect(res.candidates[0]).toMatchObject({
        offerId: w.offerId, customerName: 'AC Customer', advisorName: 'AC Advisor', backup: false, dealId: null, ready: false, agreement: null,
      });
      expect(res.candidates[0].showings.map((s) => s.id)).toEqual([w.showingId]);

      // Photographed with a bound code: ready, with who captured and which serial.
      const agreementId = await w.agreement('photo_uploaded');
      const serial = await w.code(w.advisorId, 'bound_to_agreement', agreementId);
      res = await getCloseCandidates(w.listingId, w.subAdmin, tx);
      expect(res.candidates[0].ready).toBe(true);
      expect(res.candidates[0].agreement).toMatchObject({
        id: agreementId, status: 'photo_uploaded', capturedBy: 'AC Advisor', codeSerial: serial, codeStatus: 'bound_to_agreement',
      });

      // A backup offer is listed but never ready.
      await tx.$executeRawUnsafe(`UPDATE offers SET backup_queued_at = now() WHERE id = $1::uuid`, w.offerId);
      res = await getCloseCandidates(w.listingId, w.subAdmin, tx);
      expect(res.candidates[0]).toMatchObject({ backup: true, ready: false });

      // super_admin may read it for support; an advisor — who captured it — may not.
      expect((await getCloseCandidates(w.listingId, w.superAdmin, tx)).viewerIsCloser).toBe(false);
      expect(await attempt(tx, () => getCloseCandidates(w.listingId, w.advisor, tx))).toBe('FORBIDDEN');
    });
  });

  it('the showing workspace: executor controls only for the assigned executor, never super_admin, and the agreement entry', async () => {
    await rolledBack(async (tx) => {
      const w = await world(tx);

      const exec = await getShowingWorkspace(w.showingId, w.advisor, tx);
      expect(exec.isExecutor).toBe(true);
      expect(exec.status).toBe('completed');
      expect(exec.executor?.id).toBe(w.advisorId);
      expect(exec.agreementEntry).toEqual({ offerId: w.offerId, agreementId: null, agreementStatus: null });

      // super_admin can cancel or reassign — and is never the executor.
      const sup = await getShowingWorkspace(w.showingId, w.superAdmin, tx);
      expect(sup.isExecutor).toBe(false);
      expect(sup.field).toBeNull();
      expect(sup.can.assignExecutor).toBe(true);

      // Intake reads the showing in scope but runs nothing.
      const intake = await getShowingWorkspace(w.showingId, w.intake, tx);
      expect(intake.isExecutor).toBe(false);

      // An advisor with no stake in this showing cannot see it.
      expect(await attempt(tx, () => getShowingWorkspace(w.showingId, w.otherAdvisor, tx))).toBe('showing_not_found');

      // Once an agreement exists the entry points at it.
      const agreementId = await w.agreement('filled');
      const again = await getShowingWorkspace(w.showingId, w.advisor, tx);
      expect(again.agreementEntry).toEqual({ offerId: w.offerId, agreementId, agreementStatus: 'filled' });
    });
  });
});
