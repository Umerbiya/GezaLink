/**
 * `domain/customers.ts` against a real database (implementation plan Stage 2,
 * Phase 2.2 acceptance: "`customers.test.ts` and `sql-core.db.test.ts` green" and
 * "A merge test proves no orphaned child rows").
 *
 * ---------------------------------------------------------------------------
 * Why this suite is Prisma-shaped where the Stage 1 ones are `pg`-shaped
 * ---------------------------------------------------------------------------
 * `__tests__/db-harness.ts` drives raw `pg`, because what it tests is SQL. These
 * functions are TypeScript running on Prisma, so the thing under test has to be
 * called through Prisma or it is not the thing under test.
 *
 * The rollback property is kept: every case runs inside ONE Prisma interactive
 * transaction which is aborted by throwing, and each domain call is handed that
 * transaction through the `db` parameter. Nothing is committed, so a run — pass
 * or fail — leaves no row behind. That `db` parameter is not a test affordance:
 * Phase 2.3 and 2.4 pass their own transaction for the same reason, so the
 * customer, the inquiry and the requirement land atomically.
 *
 * Skips itself without `DATABASE_URL`, exactly like the Stage 1 suites;
 * `infra/scripts/verify-phase3.sh` runs it with the self-hosted replica attached.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { prisma } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';
import { isDomainError } from '../domain/errors';
import { isPermissionDenied } from '../domain/permissions';

import {
  addCustomerContact,
  customerFacts,
  findOrCreateCustomer,
  getCustomer360,
  linkCustomerToProfile,
  mergeCustomers,
  removeCustomerContact,
  searchCustomers,
  setCustomerStatus,
  updateCustomer,
  type Db,
} from '../domain/customers';
import type { Actor } from '../domain/permissions';

const hasDatabase = Boolean(process.env.DATABASE_URL);

/** Thrown to abort the transaction once a case has finished asserting. */
class Rollback extends Error {
  constructor(readonly result: unknown) {
    super('rollback');
  }
}

/**
 * Run `fn` in a transaction that is always rolled back, and return its value.
 *
 * The timeout is raised well above Prisma's 5s default: these cases do a dozen
 * round trips each, and `_find_or_create_customer` takes advisory locks, so a
 * default-timeout abort would read as a workflow failure rather than a clock.
 */
async function rolledBack<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  try {
    await prisma.$transaction(
      async (tx) => {
        throw new Rollback(await fn(tx));
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
  } catch (e) {
    if (e instanceof Rollback) return e.result as T;
    throw e;
  }
  throw new Error('unreachable');
}

/** `expect(...).rejects` cannot see inside the rollback, so errors are captured. */
async function failureOf(fn: (tx: Db) => Promise<unknown>): Promise<string> {
  return rolledBack(async (tx) => (await attempt(tx, () => fn(tx))).code);
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SUPER: Actor = { id: '', role: 'super_admin', assignmentStatus: 'active' };

async function world(tx: Db) {
  const [{ id: superAdmin }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Super', 'super_admin') RETURNING id`;
  const [{ id: cityId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`;
  const [{ id: subCityId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO sub_cities (city_id, name) VALUES (${cityId}::uuid, 'T Sub') RETURNING id`;
  const [{ id: ownerId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Owner', 'tenant') RETURNING id`;
  const [{ id: listingId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id, updated_at)
    VALUES ('T Listing', 10000, 'apartment', 'rent', ${subCityId}::uuid, 'owner_self_listed', ${ownerId}::uuid, now())
    RETURNING id`;
  return { actor: { ...SUPER, id: superAdmin }, cityId, subCityId, ownerId, listingId };
}

/** A requirement in `new`, created the way Phase 2.4 will (through the guard). */
async function requirement(tx: Db, customerId: string, cityId: string, subCityId: string, actorId: string) {
  const [{ id }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, purpose, created_by_id)
    VALUES (${customerId}::uuid, ${cityId}::uuid, ${subCityId}::uuid, 'rent', ${actorId}::uuid)
    RETURNING id`;
  return id;
}

describe.skipIf(!hasDatabase)('domain/customers against the database', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // -------------------------------------------------------------------------
  // find / create
  // -------------------------------------------------------------------------

  it('findOrCreateCustomer normalizes, finds by any key, and never forks phone vs WhatsApp', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor } = await world(tx);
      // Deliberately un-normalized input on every key.
      const a = await findOrCreateCustomer(
        tx,
        { phone: '0911 639 555', whatsapp: '+251911639555', email: '  Abebe@Example.COM', telegram: '@Abebe_K', fullName: ' Abebe K ' },
        actor,
      );
      // Each key on its own resolves to the same customer.
      const byPhone = await findOrCreateCustomer(tx, { phone: '251911639555' }, actor);
      const byEmail = await findOrCreateCustomer(tx, { email: 'ABEBE@EXAMPLE.COM' }, actor);
      const byTelegram = await findOrCreateCustomer(tx, { telegram: 'abebe_k' }, actor);
      const contacts = await tx.customerContact.findMany({
        where: { customer_id: a },
        select: { kind: true, value: true, is_whatsapp: true, is_primary: true },
        orderBy: [{ kind: 'asc' }, { value: 'asc' }],
      });
      const name = (await tx.customer.findUniqueOrThrow({ where: { id: a }, select: { full_name: true } })).full_name;
      return { a, byPhone, byEmail, byTelegram, contacts, name };
    });

    expect(out.byPhone).toBe(out.a);
    expect(out.byEmail).toBe(out.a);
    expect(out.byTelegram).toBe(out.a);
    expect(out.name).toBe('Abebe K');
    // One phone row, flagged WhatsApp — not a `phone` row and a `whatsapp` row,
    // which is the fork `customer_contact_points` allowed (diagnosis §6.5).
    // `orderBy: { kind: 'asc' }` is the Postgres ENUM order, i.e. the order
    // `ContactKind` declares: phone, email, telegram.
    expect(out.contacts).toEqual([
      { kind: 'phone', value: '+251911639555', is_whatsapp: true, is_primary: true },
      { kind: 'email', value: 'abebe@example.com', is_whatsapp: false, is_primary: true },
      { kind: 'telegram', value: 'abebe_k', is_whatsapp: false, is_primary: true },
    ]);
  });

  it('findOrCreateCustomer raises on a supplied-but-unusable key, and on no key at all', async () => {
    expect(await failureOf((tx) => findOrCreateCustomer(tx, { phone: '0911' }, null))).toBe('invalid_phone');
    expect(await failureOf((tx) => findOrCreateCustomer(tx, { email: 'abebe' }, null))).toBe('invalid_email');
    expect(await failureOf((tx) => findOrCreateCustomer(tx, { telegram: 'a' }, null))).toBe('invalid_telegram');
    // Normalized in TS before the call, so the SQL never sees a bad value — but
    // "nothing to key on" still has to be an error, not a silent null customer.
    expect(await failureOf((tx) => findOrCreateCustomer(tx, {}, null))).toContain('customer_key_required');
  });

  it('linkCustomerToProfile links on a VERIFIED phone only, and adopts the guest inquiries', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor, listingId } = await world(tx);
      const [{ id: profileId }] = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Tenant', 'tenant') RETURNING id`;
      await tx.$executeRaw`
        INSERT INTO ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "createdAt", "updatedAt")
        VALUES (${profileId}::uuid, 'T Tenant', 'tenant-' || ${profileId} || '@example.com', false,
                '+251911222333', false, now(), now())`;

      // A guest inquiry keyed on that number, before any account existed.
      const guest = await findOrCreateCustomer(tx, { phone: '+251911222333' }, actor);
      await tx.$executeRaw`
        INSERT INTO inquiries (channel, listing_id, customer_id, contact_value)
        VALUES ('contact_property', ${listingId}::uuid, ${guest}::uuid, '+251911222333')`;

      const unverified = await linkCustomerToProfile(profileId, tx);
      await tx.$executeRaw`UPDATE ba_user SET "phoneNumberVerified" = true WHERE id = ${profileId}::uuid`;
      const verified = await linkCustomerToProfile(profileId, tx);

      const contact = await tx.customerContact.findFirstOrThrow({
        where: { customer_id: guest, kind: 'phone' },
        select: { verified_at: true },
      });
      const adopted = await tx.inquiry.count({ where: { customer_id: guest, profile_id: profileId } });
      return { guest, unverified, verified, verifiedAt: contact.verified_at, adopted };
    });

    // The whole point of replacing `adopt_guest_activity`: an unverified claim
    // links nothing at all (diagnosis §6.6).
    expect(out.unverified).toBeNull();
    expect(out.verified).toBe(out.guest);
    expect(out.verifiedAt).not.toBeNull();
    expect(out.adopted).toBe(1);
  });

  // -------------------------------------------------------------------------
  // update / contacts
  // -------------------------------------------------------------------------

  it('updateCustomer writes a customer_updated audit row holding only what changed', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor } = await world(tx);
      const id = await findOrCreateCustomer(tx, { phone: '0911000001', fullName: 'Old Name' }, actor);
      const first = await updateCustomer(id, { fullName: 'New Name', preferredChannel: 'whatsapp' }, actor, tx);
      // A write that changes nothing must not leave an audit row saying it did.
      const second = await updateCustomer(id, { fullName: 'New Name' }, actor, tx);
      const audits = await tx.auditLog.findMany({
        where: { action: 'customer_updated', entity_id: id },
        select: { old_value: true, new_value: true },
      });
      return { first, second, audits };
    });

    expect(out.first.changed.sort()).toEqual(['full_name', 'preferred_channel']);
    expect(out.second.changed).toEqual([]);
    expect(out.audits).toHaveLength(1);
    expect(out.audits[0].old_value).toEqual({ full_name: 'Old Name', preferred_channel: null });
    expect(out.audits[0].new_value).toEqual({ full_name: 'New Name', preferred_channel: 'whatsapp' });
  });

  it('addCustomerContact refuses a value another customer holds, and names it only to a merger', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor, cityId } = await world(tx);
      const mine = await findOrCreateCustomer(tx, { email: 'mine@example.com' }, actor);
      const theirs = await findOrCreateCustomer(tx, { phone: '0911000002' }, actor);

      const intake: Actor = { id: actor.id, role: 'intake_agent', assignmentStatus: 'active', cityIds: [cityId] };
      // Give `mine` a place in the agent's city so `customer.update` is granted
      // by the matrix rather than by the creator fallback.
      await requirement(tx, mine, cityId, (await world(tx)).subCityId, actor.id);

      const asSuper = await attempt(tx, () => addCustomerContact(mine, { kind: 'phone', value: '0911000002' }, actor, tx));
      const asIntake = await attempt(tx, () => addCustomerContact(mine, { kind: 'phone', value: '0911000002' }, intake, tx));
      return { theirs, asSuper, asIntake };
    });

    expect(out.asSuper.code).toBe('contact_belongs_to_other_customer');
    // `customer.merge` is the city admin's and super admin's row, so only they
    // learn which customer it is. To an intake agent that would be a disclosure
    // that this number is on file — which is what the masked directory in
    // `searchCustomers` is careful not to leak.
    expect(out.asSuper.data).toEqual({ customer_id: out.theirs });
    expect(out.asIntake.code).toBe('contact_belongs_to_other_customer');
    expect(out.asIntake.data).toBeUndefined();
  });

  it('addCustomerContact normalizes, makes the first of a kind primary, and promotes idempotently', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor } = await world(tx);
      const id = await findOrCreateCustomer(tx, { phone: '0911000003' }, actor);
      const second = await addCustomerContact(id, { kind: 'phone', value: '0922 000 004', isWhatsapp: true }, actor, tx);
      const email = await addCustomerContact(id, { kind: 'email', value: ' Me@Example.COM ' }, actor, tx);
      const promoted = await addCustomerContact(id, { kind: 'phone', value: '+251922000004', isPrimary: true }, actor, tx);
      const primaries = await tx.customerContact.count({ where: { customer_id: id, kind: 'phone', is_primary: true } });
      const rows = await tx.customerContact.count({ where: { customer_id: id } });
      return { second, email, promoted, primaries, rows };
    });

    expect(out.second.value).toBe('+251922000004');
    expect(out.second.is_whatsapp).toBe(true);
    expect(out.second.is_primary).toBe(false);
    expect(out.email.value).toBe('me@example.com');
    expect(out.email.is_primary).toBe(true);
    // Re-adding the same value is a promotion, never a second row — the unique
    // index would refuse one, and silently swallowing that would be worse.
    expect(out.promoted.id).toBe(out.second.id);
    expect(out.promoted.is_primary).toBe(true);
    expect(out.primaries).toBe(1);
    expect(out.rows).toBe(3);
  });

  it('removeCustomerContact refuses the last way back to a person, and a verified value', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor } = await world(tx);
      const id = await findOrCreateCustomer(tx, { phone: '0911000005' }, actor);
      const only = await tx.customerContact.findFirstOrThrow({ where: { customer_id: id }, select: { id: true } });
      const last = await attempt(tx, () => removeCustomerContact(only.id, actor, tx));

      const extra = await addCustomerContact(id, { kind: 'email', value: 'x@example.com' }, actor, tx);
      const ok = await removeCustomerContact(extra.id, actor, tx);

      const verified = await addCustomerContact(id, { kind: 'email', value: 'y@example.com' }, actor, tx);
      await tx.customerContact.update({ where: { id: verified.id }, data: { verified_at: new Date() } });
      const refusedVerified = await attempt(tx, () => removeCustomerContact(verified.id, actor, tx));
      return { last, ok, refusedVerified };
    });

    expect(out.last.code).toBe('last_customer_contact');
    expect(out.ok.id).toBeTruthy();
    expect(out.refusedVerified.code).toBe('contact_verified');
  });

  // -------------------------------------------------------------------------
  // status
  // -------------------------------------------------------------------------

  it('setCustomerStatus goes through the guard: legal edges only, block needs a reason', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor } = await world(tx);
      const id = await findOrCreateCustomer(tx, { phone: '0911000006' }, actor);
      const noReason = await attempt(tx, () => setCustomerStatus(id, 'blocked', null, actor, tx));
      await setCustomerStatus(id, 'blocked', 'abusive', actor, tx);
      const row = await tx.customer.findUniqueOrThrow({
        where: { id },
        select: { status: true, blocked_reason: true },
      });
      const noop = await attempt(tx, () => setCustomerStatus(id, 'blocked', 'again', actor, tx));
      const audits = await tx.auditLog.count({ where: { action: 'customer_status_changed', entity_id: id } });
      return { noReason, row, noop, audits };
    });

    expect(out.noReason.code).toBe('block_reason_required');
    expect(out.row).toEqual({ status: 'blocked', blocked_reason: 'abusive' });
    expect(out.noop.code).toBe('illegal_transition');
    expect(out.audits).toBe(1);
  });

  // -------------------------------------------------------------------------
  // merge — the phase's acceptance criterion
  // -------------------------------------------------------------------------

  it('mergeCustomers moves every child and leaves NO orphan pointing at the source', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor, cityId, subCityId, listingId, ownerId } = await world(tx);

      // Source: a phone-only caller with a filed requirement and work on it.
      const source = await findOrCreateCustomer(tx, { phone: '0911000007', fullName: 'Abebe K' }, actor);
      const req = await requirement(tx, source, cityId, subCityId, actor.id);
      await tx.$executeRaw`
        INSERT INTO inquiries (channel, listing_id, customer_id, requirement_id, outcome, handled_at)
        VALUES ('contact_property', ${listingId}::uuid, ${source}::uuid, ${req}::uuid, 'linked', now())`;
      // …plus one inquiry that never reached a requirement, which the cascade
      // cannot carry and the sweep has to.
      await tx.$executeRaw`
        INSERT INTO inquiries (channel, customer_id, contact_value)
        VALUES ('phone_call', ${source}::uuid, '+251911000007')`;
      await tx.$executeRaw`
        INSERT INTO activities (customer_id, requirement_id, type, direction, disposition, actor_id)
        VALUES (${source}::uuid, ${req}::uuid, 'call', 'outbound', 'connected', ${actor.id}::uuid)`;
      await tx.$executeRaw`
        INSERT INTO activities (customer_id, type, body, actor_id)
        VALUES (${source}::uuid, 'note', 'no requirement yet', ${actor.id}::uuid)`;
      await tx.$executeRaw`
        INSERT INTO follow_ups (customer_id, requirement_id, reason, due_at, assigned_to_id)
        VALUES (${source}::uuid, ${req}::uuid, 'missed_call', now() + interval '1 day', ${actor.id}::uuid)`;
      await tx.$executeRaw`
        INSERT INTO offers (listing_id, tenant_id, customer_id, requirement_id, occupant_count, move_in_date,
                            initial_amount, current_amount)
        VALUES (${listingId}::uuid, ${ownerId}::uuid, ${source}::uuid, ${req}::uuid, 2, current_date, 9000, 9000)`;
      await tx.$executeRaw`
        INSERT INTO showing_requests (listing_id, client_id, customer_id, requirement_id)
        VALUES (${listingId}::uuid, ${ownerId}::uuid, ${source}::uuid, ${req}::uuid)`;

      // Target: the guest who signed up with an e-mail and a SECOND phone — the
      // shape D7 names as the reason merge exists at all ("an email-only guest
      // and a phone-only caller"). Its phone is primary, so moving the source's
      // primary phone onto it is the `uq_customer_primary_contact` collision the
      // merge has to defuse rather than crash on.
      const target = await findOrCreateCustomer(
        tx,
        { email: 'abebe@example.com', phone: '0912000099' },
        actor,
      );
      await addCustomerContact(source, { kind: 'telegram', value: '@abebe_k' }, actor, tx);

      const result = await mergeCustomers(source, target, actor, 'same person, two channels', tx);

      const leftOnSource = {
        requirements: await tx.propertyRequirement.count({ where: { customer_id: source } }),
        inquiries: await tx.inquiry.count({ where: { customer_id: source } }),
        offers: await tx.offer.count({ where: { customer_id: source } }),
        showings: await tx.showingRequest.count({ where: { customer_id: source } }),
        activities: await tx.activity.count({ where: { customer_id: source } }),
        followUps: await tx.followUp.count({ where: { customer_id: source } }),
        contacts: await tx.customerContact.count({ where: { customer_id: source } }),
      };
      const onTarget = {
        requirements: await tx.propertyRequirement.count({ where: { customer_id: target } }),
        inquiries: await tx.inquiry.count({ where: { customer_id: target } }),
        offers: await tx.offer.count({ where: { customer_id: target } }),
        showings: await tx.showingRequest.count({ where: { customer_id: target } }),
        activities: await tx.activity.count({ where: { customer_id: target } }),
        followUps: await tx.followUp.count({ where: { customer_id: target } }),
        contacts: await tx.customerContact.count({ where: { customer_id: target } }),
      };
      const sourceRow = await tx.customer.findUniqueOrThrow({
        where: { id: source },
        select: { status: true, merged_into_id: true },
      });
      const targetRow = await tx.customer.findUniqueOrThrow({
        where: { id: target },
        select: { full_name: true },
      });
      const targetContacts = await tx.customerContact.findMany({
        where: { customer_id: target },
        select: { kind: true, value: true, is_primary: true },
        orderBy: [{ kind: 'asc' }, { value: 'asc' }],
      });
      // The composite FKs must still hold: every child's customer_id has to
      // match its requirement's, or the row is an orphan the merge created.
      const [{ mismatched }] = await tx.$queryRaw<Array<{ mismatched: bigint }>>`
        SELECT (
          (SELECT count(*) FROM inquiries i JOIN property_requirements r ON r.id = i.requirement_id
            WHERE i.customer_id IS DISTINCT FROM r.customer_id) +
          (SELECT count(*) FROM activities a JOIN property_requirements r ON r.id = a.requirement_id
            WHERE a.customer_id IS DISTINCT FROM r.customer_id) +
          (SELECT count(*) FROM follow_ups f JOIN property_requirements r ON r.id = f.requirement_id
            WHERE f.customer_id IS DISTINCT FROM r.customer_id) +
          (SELECT count(*) FROM offers o JOIN property_requirements r ON r.id = o.requirement_id
            WHERE o.customer_id IS DISTINCT FROM r.customer_id) +
          (SELECT count(*) FROM showing_requests s JOIN property_requirements r ON r.id = s.requirement_id
            WHERE s.customer_id IS DISTINCT FROM r.customer_id)
        ) AS mismatched`;
      const audit = await tx.auditLog.findFirstOrThrow({
        where: { action: 'customer_merged', entity_id: target },
        select: { old_value: true, note: true },
      });
      return { source, target, result, leftOnSource, onTarget, sourceRow, targetRow, targetContacts, mismatched, audit };
    });

    // Nothing is left pointing at the source.
    expect(out.leftOnSource).toEqual({
      requirements: 0,
      inquiries: 0,
      offers: 0,
      showings: 0,
      activities: 0,
      followUps: 0,
      contacts: 0,
    });
    expect(out.onTarget).toEqual({
      requirements: 1,
      inquiries: 2,
      offers: 1,
      showings: 1,
      activities: 2,
      followUps: 1,
      // the target's own phone + e-mail, plus the source's phone and telegram.
      contacts: 4,
    });
    expect(out.mismatched).toBe(0n);
    expect(out.result.moved.requirements).toBe(1);
    expect(out.result.moved.inquiries).toBe(2);
    expect(out.result.moved.contacts).toBe(2);
    // Zero, and that is the expected number: `uq_customer_contact_kind_value` is
    // unique ACROSS customers, so two customers can never hold the same
    // (kind, value) in the first place. The skip branch is there for data that
    // predates the constraint, not for a case this schema can produce.
    expect(out.result.moved.duplicateContacts).toBe(0);
    // One primary phone, the target's own: the moved row was demoted rather than
    // colliding with `uq_customer_primary_contact`.
    expect(out.targetContacts).toEqual([
      { kind: 'phone', value: '+251911000007', is_primary: false },
      { kind: 'phone', value: '+251912000099', is_primary: true },
      { kind: 'email', value: 'abebe@example.com', is_primary: true },
      { kind: 'telegram', value: 'abebe_k', is_primary: true },
    ]);
    expect(out.sourceRow).toEqual({ status: 'inactive', merged_into_id: out.target });
    // A blank target keeps the source's name rather than losing it.
    expect(out.targetRow.full_name).toBe('Abebe K');
    expect(out.audit.old_value).toEqual({ customer_id: out.source });
    expect(out.audit.note).toBe('same person, two channels');
  });

  it('mergeCustomers refuses itself, a merged side, and two profiles', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor } = await world(tx);
      const a = await findOrCreateCustomer(tx, { phone: '0911000008' }, actor);
      const b = await findOrCreateCustomer(tx, { phone: '0911000009' }, actor);
      const c = await findOrCreateCustomer(tx, { phone: '0911000010' }, actor);

      const self = await attempt(tx, () => mergeCustomers(a, a, actor, null, tx));

      // Two accounts are two people as far as anything here can tell, and
      // picking one to orphan is not a decision an automatic rule should make.
      const [{ id: p1 }] = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'P1', 'tenant') RETURNING id`;
      const [{ id: p2 }] = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'P2', 'tenant') RETURNING id`;
      await tx.customer.update({ where: { id: b }, data: { profile_id: p1 } });
      await tx.customer.update({ where: { id: c }, data: { profile_id: p2 } });
      const twoProfiles = await attempt(tx, () => mergeCustomers(b, c, actor, null, tx));

      await mergeCustomers(a, b, actor, null, tx);
      const alreadyMerged = await attempt(tx, () => mergeCustomers(a, c, actor, null, tx));
      const profileMoved = await tx.customer.findUniqueOrThrow({
        where: { id: b },
        select: { profile_id: true },
      });
      return { self, twoProfiles, alreadyMerged, profileMoved, p1 };
    });

    expect(out.self.code).toBe('customer_merge_self');
    expect(out.twoProfiles.code).toBe('customer_merge_profile_conflict');
    expect(out.alreadyMerged.code).toBe('customer_merged');
    // The target keeps its own profile; a source without one takes nothing.
    expect(out.profileMoved.profile_id).toBe(out.p1);
  });

  it('a merged customer is read-only', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor } = await world(tx);
      const a = await findOrCreateCustomer(tx, { phone: '0911000011' }, actor);
      const b = await findOrCreateCustomer(tx, { phone: '0911000012' }, actor);
      await mergeCustomers(a, b, actor, null, tx);
      return {
        update: await attempt(tx, () => updateCustomer(a, { fullName: 'Nope' }, actor, tx)),
        contact: await attempt(tx, () => addCustomerContact(a, { kind: 'email', value: 'n@example.com' }, actor, tx)),
        facts: await customerFacts(tx, a),
      };
    });
    expect(out.update.code).toBe('customer_merged');
    expect(out.contact.code).toBe('customer_merged');
    expect(out.facts.mergedIntoId).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // read models
  // -------------------------------------------------------------------------

  it('getCustomer360 assembles the whole picture, and clips + flags what scope hides', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor, cityId, subCityId, listingId, ownerId } = await world(tx);
      const other = await world(tx);

      const id = await findOrCreateCustomer(tx, { phone: '0911000013', fullName: 'Abebe K' }, actor);
      const here = await requirement(tx, id, cityId, subCityId, actor.id);
      const elsewhere = await requirement(tx, id, other.cityId, other.subCityId, actor.id);
      await tx.$executeRaw`
        INSERT INTO requirement_listings (requirement_id, listing_id, status, source, added_by_id)
        VALUES (${here}::uuid, ${listingId}::uuid, 'interested', 'inquiry', ${actor.id}::uuid)`;
      await tx.$executeRaw`
        INSERT INTO offers (listing_id, tenant_id, customer_id, requirement_id, occupant_count, move_in_date,
                            initial_amount, current_amount, status_v2)
        VALUES (${listingId}::uuid, ${ownerId}::uuid, ${id}::uuid, ${here}::uuid, 2, current_date, 9000, 9500, NULL)`;
      await tx.$executeRaw`
        INSERT INTO showing_requests (listing_id, client_id, customer_id, requirement_id, assigned_rep_id)
        VALUES (${listingId}::uuid, ${ownerId}::uuid, ${id}::uuid, ${here}::uuid, ${actor.id}::uuid)`;
      await tx.$executeRaw`
        INSERT INTO activities (customer_id, requirement_id, type, direction, disposition, actor_id)
        VALUES (${id}::uuid, ${here}::uuid, 'call', 'inbound', 'connected', ${actor.id}::uuid)`;
      await tx.$executeRaw`
        INSERT INTO follow_ups (customer_id, requirement_id, reason, due_at, assigned_to_id)
        VALUES (${id}::uuid, ${here}::uuid, 'customer_requested', now() + interval '2 days', ${actor.id}::uuid)`;

      const full = await getCustomer360(id, actor, tx);
      const intake: Actor = { id: actor.id, role: 'intake_agent', assignmentStatus: 'active', cityIds: [cityId] };
      const clipped = await getCustomer360(id, intake, tx);
      return { here, elsewhere, full, clipped };
    });

    expect(out.full.full_name).toBe('Abebe K');
    expect(out.full.contacts).toHaveLength(1);
    expect(out.full.requirements.map((r) => r.id).sort()).toEqual([out.here, out.elsewhere].sort());
    expect(out.full.scope_limited).toBe(false);
    const here = out.full.requirements.find((r) => r.id === out.here)!;
    expect(here.live).toBe(true);
    expect(here.shortlist).toHaveLength(1);
    expect(here.shortlist[0].status).toBe('interested');
    expect(here.showings).toHaveLength(1);
    expect(here.showings[0].executor_name).toBe('T Super');
    expect(here.offers).toHaveLength(1);
    // `current_amount` is the latest proposed figure, which is what the card shows.
    expect(here.offers[0].current_amount).toBe('9500');
    expect(here.offers[0].ghost).toBe(false);
    expect(out.full.activities).toHaveLength(1);
    expect(out.full.follow_ups).toHaveLength(1);

    // The agent's own city only, and told so — rather than shown a customer who
    // looks like they have no other history.
    expect(out.clipped.requirements.map((r) => r.id)).toEqual([out.here]);
    expect(out.clipped.scope_limited).toBe(true);
  });

  it('searchCustomers finds by every normalized key and by name, masks, and scopes intake', async () => {
    const out = await rolledBack(async (tx) => {
      const { actor, cityId, subCityId } = await world(tx);
      const other = await world(tx);

      const mine = await findOrCreateCustomer(
        tx,
        { phone: '0913000001', email: 'Hana@Example.com', telegram: '@hana_g', fullName: 'Hana Girma' },
        actor,
      );
      await requirement(tx, mine, cityId, subCityId, actor.id);
      const elsewhere = await findOrCreateCustomer(tx, { phone: '0913000002', fullName: 'Hana Tesfaye' }, actor);
      await requirement(tx, elsewhere, other.cityId, other.subCityId, actor.id);

      // A DIFFERENT actor from the one that created the customers: the scope
      // clause also admits `created_by_id = actor.id` (a customer captured
      // mid-call has no city yet), so reusing the creator's id here would pass
      // the city assertion for the wrong reason.
      const intake: Actor = { id: other.actor.id, role: 'intake_agent', assignmentStatus: 'active', cityIds: [cityId] };
      return {
        mine,
        elsewhere,
        byPhone: await searchCustomers('0913 000 001', actor, {}, tx),
        byEmail: await searchCustomers('HANA@example.com', actor, {}, tx),
        byTelegram: await searchCustomers('@hana_g', actor, {}, tx),
        byFragment: await searchCustomers('000001', actor, {}, tx),
        byName: await searchCustomers('Hana', actor, {}, tx),
        scoped: await searchCustomers('Hana', intake, {}, tx),
        // …and the one they captured themselves, wherever it is, which is the
        // other half of the clause.
        captured: await searchCustomers(
          'Hana',
          { id: actor.id, role: 'intake_agent', assignmentStatus: 'active', cityIds: [] },
          {},
          tx,
        ),
        tooShort: await attempt(tx, () => searchCustomers('a', actor, {}, tx)),
      };
    });

    for (const key of ['byPhone', 'byEmail', 'byTelegram', 'byFragment'] as const) {
      expect(out[key].hits.map((h) => h.id), key).toEqual([out.mine]);
    }
    // The interpretation is reported so "nothing found" can be told apart from
    // "that was never read as a phone number".
    expect(out.byPhone.interpreted.phone).toBe('+251913000001');
    expect(out.byFragment.interpreted.phone).toBeNull();
    expect(out.byFragment.interpreted.digit_fragment).toBe('000001');
    expect(out.byName.interpreted.name_term).toBe('Hana');

    expect(out.byName.hits.map((h) => h.id).sort()).toEqual([out.mine, out.elsewhere].sort());
    // Intake is city-scoped; the same name in another city is not theirs.
    expect(out.scoped.hits.map((h) => h.id)).toEqual([out.mine]);
    // An agent with no city assignment at all still finds the people they
    // captured — and nothing else. Fail-closed, like the matrix.
    expect(out.captured.hits.map((h) => h.id).sort()).toEqual([out.mine, out.elsewhere].sort());

    const masked = out.byPhone.hits[0].contacts;
    expect(masked.find((c) => c.kind === 'phone')!.masked).toBe('+251••••••001');
    expect(masked.find((c) => c.kind === 'email')!.masked).toBe('ha••@example.com');
    expect(masked.find((c) => c.kind === 'telegram')!.masked).toBe('@hana_g');
    expect(out.byPhone.hits[0].requirement_count).toBe(1);
    expect(out.byPhone.hits[0].live_requirement_count).toBe(1);
    expect(out.tooShort.code).toBe('invalid_input');
  });

  it('searchCustomers is denied to the roles §2.1 denies customer.find', async () => {
    const out = await rolledBack(async (tx) => {
      const { cityId, subCityId } = await world(tx);
      const cityAdmin: Actor = { id: 'ca', role: 'city_admin', assignmentStatus: 'active', cityIds: [cityId] };
      const subCityAdmin: Actor = {
        id: 'sa',
        role: 'subcity_admin',
        assignmentStatus: 'active',
        cityIds: [cityId],
        subCityIds: [subCityId],
      };
      return {
        cityAdmin: await attempt(tx, () => searchCustomers('Hana', cityAdmin, {}, tx)),
        subCityAdmin: await attempt(tx, () => searchCustomers('Hana', subCityAdmin, {}, tx)),
      };
    });
    // Transcribed as written: the lookup is intake's and the advisor's working
    // tool, and an admin reaches a customer through their own oversight lists.
    expect(out.cityAdmin.code).toContain('not allowed');
    expect(out.subCityAdmin.code).toContain('not allowed');
  });
});

let savepointSeq = 0;

/**
 * Run `fn`, returning its error's wire code (and exposed data) instead of
 * throwing — inside a SAVEPOINT that is always rolled back.
 *
 * The savepoint is not optional. A statement that raises inside a Postgres
 * transaction aborts the whole block: every later statement gets
 * `current transaction is aborted, commands ignored until end of transaction`.
 * So a case that asserts one refusal and then carries on has to undo the failed
 * statement, which is what `db-harness.ts#attempt` does for the Stage 1 suites.
 * Prisma has no savepoint API, but an interactive transaction is one pinned
 * session, so the raw statements work exactly as they do there.
 *
 * It also rolls back on SUCCESS, so a negative case that unexpectedly passes
 * leaves nothing behind to corrupt the assertions after it — the failure is the
 * returned `__no_error__`, not a polluted fixture.
 */
async function attempt(tx: Db, fn: () => Promise<unknown>): Promise<{ code: string; data?: unknown }> {
  const sp = `sp_${++savepointSeq}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
  try {
    await fn();
    return { code: '__no_error__' };
  } catch (e) {
    // The code a caller actually sees: `DomainError.code`, a permission denial's
    // message, or — for a `RAISE EXCEPTION` from the SQL core — the bare text
    // `extractPgMessage` recovers from Prisma's wrapper. Reading
    // `PrismaClientKnownRequestError.code` instead would assert `P2010` for
    // every single SQL refusal.
    const code = isDomainError(e)
      ? e.code
      : isPermissionDenied(e)
        ? e.appError.message
        : extractPgMessage(e);
    return { code, data: isDomainError(e) ? e.data : undefined };
  } finally {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
  }
}
