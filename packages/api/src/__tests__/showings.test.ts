/**
 * Phase 2.6's no-database half for `domain/showings.ts`: the vocabularies, the
 * slot arithmetic, the authorization decisions, and `bookShowing`'s / the
 * execution wrappers' preconditions against a stub transaction.
 *
 * The SQL those wrappers call — `start_broker_showing`, `complete_broker_showing`,
 * `_cancel_showing`, `_reschedule_showing`, the customer RPCs — is in
 * `showings.db.test.ts`; this suite proves the TypeScript refuses first, and with
 * the right code, so an executor-only rule never depends on the database being
 * reachable.
 */

import { describe, it, expect, vi } from 'vitest';

import type { Actor } from '../domain/permissions';
import { isPermissionDenied } from '../domain/permissions';
import { DomainError, isDomainError } from '../domain/errors';
import {
  BLOCK_TYPES,
  SHOWING_OUTCOMES,
  STAFF_CANCEL_REASONS,
  bookShowing,
  cancelShowing,
  completeShowing,
  formatSlotWhen,
  futureSlot,
  isShowingOutcome,
  isStaffCancelReason,
  rescheduleShowing,
  showingScopeOf,
  startShowing,
  synthesizeCalendar,
  verifyShowingCode,
  visibilityWhere,
  type ShowingFacts,
} from '../domain/showings';

const advisor: Actor = { id: 'adv', role: 'advisor', assignmentStatus: 'active', cityIds: ['c1'], subCityIds: ['s1'] };
const otherAdvisor: Actor = { id: 'adv2', role: 'advisor', assignmentStatus: 'active', cityIds: ['c1'], subCityIds: ['s1'] };
const subAdmin: Actor = { id: 'sa', role: 'subcity_admin', assignmentStatus: 'active', cityIds: ['c1'], subCityIds: ['s1'] };
const cityAdmin: Actor = { id: 'ca', role: 'city_admin', assignmentStatus: 'active', cityIds: ['c1'] };
const superAdmin: Actor = { id: 'su', role: 'super_admin', assignmentStatus: 'active' };
const intake: Actor = { id: 'in', role: 'intake_agent', assignmentStatus: 'active', cityIds: ['c1'] };
const farIntake: Actor = { id: 'in2', role: 'intake_agent', assignmentStatus: 'active', cityIds: ['c2'] };
const broker: Actor = { id: 'br', role: 'local_broker', assignmentStatus: 'active', isPremiumBroker: true };

const facts = (over: Partial<ShowingFacts> = {}): ShowingFacts => ({
  id: 'sh1',
  status: 'confirmed',
  listingId: 'l1',
  listingTitle: 'Bole 2BR',
  cityId: 'c1',
  subCityId: 's1',
  listingResponderId: 'owner',
  requirementId: 'r1',
  customerId: 'cu1',
  customerProfileId: 'cust',
  executorId: 'adv',
  currentAdvisorId: 'adv',
  requirementStatus: 'active',
  scheduledAt: new Date('2030-01-01T09:00:00Z'),
  codeVerified: false,
  ...over,
});

const rejects = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected a rejection');
};

describe('vocabularies', () => {
  it('knows the five legacy outcomes the SQL accepts, and nothing else', () => {
    expect([...SHOWING_OUTCOMES]).toEqual(['interested', 'not_interested', 'needs_follow_up', 'owner_cancelled', 'tenant_did_not_attend']);
    expect(isShowingOutcome('interested')).toBe(true);
    expect(isShowingOutcome('sold')).toBe(false);
    expect(isShowingOutcome(undefined)).toBe(false);
  });

  it('lets a person choose three cancel reasons; the system owns the other three', () => {
    expect([...STAFF_CANCEL_REASONS]).toEqual(['customer_cancelled', 'owner_cancelled', 'executor_unavailable']);
    for (const system of ['listing_unavailable', 'requirement_closed', 'bypassed']) {
      expect(isStaffCancelReason(system)).toBe(false);
    }
    expect(isStaffCancelReason('toString')).toBe(false);
  });

  it('blocks are the two non-showing slot types', () => {
    expect([...BLOCK_TYPES]).toEqual(['personal_time', 'company_activity']);
  });
});

describe('futureSlot / formatSlotWhen', () => {
  const now = new Date('2030-01-01T10:00:00Z');

  it('decodes a slot key into bounds', () => {
    const s = futureSlot('2030-01-02#2', now);
    expect(s.start.toISOString()).toBe('2030-01-02T09:00:00.000Z');
    expect(s.end.toISOString()).toBe('2030-01-02T12:00:00.000Z');
    expect(s).toMatchObject({ date: '2030-01-02', index: 2 });
  });

  it('refuses a malformed key and a slot that has passed, by code', () => {
    for (const bad of ['', 'nope', '2030-01-02#9', '2030-01-02']) {
      expect((() => { try { futureSlot(bad, now); } catch (e) { return e; } })()).toMatchObject({ code: 'invalid_input' });
    }
    // 09:00 today is before `now` (10:00).
    expect((() => { try { futureSlot('2030-01-01#2', now); } catch (e) { return e; } })()).toMatchObject({ code: 'slot_in_past' });
  });

  it('labels a slot for a notification', () => {
    expect(formatSlotWhen('2030-01-02', 3)).toBe('Wed, Jan 2, 14:00–17:00');
  });
});

describe('synthesizeCalendar', () => {
  it('synthesizes four available slots a day and marks booked and blocked ones unschedulable', async () => {
    const now = new Date('2030-01-01T00:00:00Z');
    const findMany = vi.fn(async () => [
      { start_at: new Date('2030-01-01T09:00:00Z'), slot_type: 'showing_scheduled' },
      { start_at: new Date('2030-01-01T14:00:00Z'), slot_type: 'personal_time' },
    ]);
    const db = { calendarSlot: { findMany } } as never;
    const slots = await synthesizeCalendar(db, 'exec', now);

    expect(slots).toHaveLength(15 * 4);
    const byKey = new Map(slots.map((s) => [s.key, s]));
    expect(byKey.get('2030-01-01#2')).toMatchObject({ state: 'showing_scheduled', schedulable: false });
    expect(byKey.get('2030-01-01#3')).toMatchObject({ state: 'personal_time', schedulable: false });
    expect(byKey.get('2030-01-01#1')).toMatchObject({ state: 'available', schedulable: true });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ owner_id: 'exec' }) }));
  });

  it('drops a slot that has already started today', async () => {
    const now = new Date('2030-01-01T10:00:00Z');
    const slots = await synthesizeCalendar({ calendarSlot: { findMany: async () => [] } } as never, 'exec', now);
    expect(slots.some((s) => s.key === '2030-01-01#1' || s.key === '2030-01-01#2')).toBe(false);
    expect(slots[0].key).toBe('2030-01-01#3');
  });
});

describe('visibilityWhere narrows by role', () => {
  it('is unscoped for super_admin and city-scoped for intake and city admin', () => {
    expect(visibilityWhere(superAdmin)).toEqual({});
    expect(visibilityWhere(intake)).toEqual({ city_id: { in: ['c1'] } });
    expect(visibilityWhere(cityAdmin)).toEqual({ city_id: { in: ['c1'] } });
  });

  it('gives a SubCity Admin their sub-city plus what they conduct, and an advisor their requirements plus what they conduct', () => {
    expect(visibilityWhere(subAdmin)).toEqual({ OR: [{ sub_city_id: { in: ['s1'] } }, { assigned_rep_id: 'sa' }] });
    expect(visibilityWhere(advisor)).toEqual({ OR: [{ requirement: { current_advisor_id: 'adv' } }, { assigned_rep_id: 'adv' }] });
  });

  it('gives a broker only what they conduct', () => {
    expect(visibilityWhere(broker)).toEqual({ assigned_rep_id: 'br' });
  });
});

describe('showingScopeOf', () => {
  it('carries the facts the matrix needs, with the executor as the showing’s assignment', () => {
    expect(showingScopeOf(facts({ executorId: 'sa' }))).toEqual({
      cityId: 'c1',
      subCityId: 's1',
      currentAdvisorId: 'adv',
      requirementStatus: 'active',
      listingResponderId: 'owner',
      customerProfileId: 'cust',
      executorId: 'sa',
      showingStatus: 'confirmed',
    });
  });
});

/** A stub transaction for the wrappers that load a showing then call SQL. */
function stubDb(f: ShowingFacts, extra: Record<string, unknown> = {}) {
  const executeRaw = vi.fn(async () => 1);
  const db = {
    showingRequest: {
      findUnique: vi.fn(async () => ({
        id: f.id,
        status_v2: f.status,
        listing_id: f.listingId,
        customer_id: f.customerId,
        client_id: f.customerProfileId,
        requirement_id: f.requirementId,
        assigned_rep_id: f.executorId,
        scheduled_at: f.scheduledAt,
        code_verified_at: f.codeVerified ? new Date() : null,
        listing: {
          title: f.listingTitle,
          sub_city_id: f.subCityId,
          local_broker_id: null,
          owner_id: f.listingResponderId,
          sub_city: { city_id: f.cityId },
        },
        customer: { profile_id: f.customerProfileId },
        requirement: { status: f.requirementStatus, current_advisor_id: f.currentAdvisorId },
        verification_code: '123456',
        client: { phone_number: '+251911000001', full_name: 'Abebe Kebede' },
        assigned_rep: { phone_number: '+251911000002' },
      })),
    },
    $executeRaw: executeRaw,
    ...extra,
  };
  return { db: db as never, executeRaw };
}

describe('execution is an assignment, not a role (matrix, before the SQL)', () => {
  it('super_admin is refused on every physical step, even on a showing in scope', async () => {
    const { db } = stubDb(facts());
    for (const run of [
      () => startShowing('sh1', 9, 38, superAdmin, db),
      () => verifyShowingCode('sh1', '123456', superAdmin, db),
      () => completeShowing('sh1', 'interested', null, superAdmin, db),
      () => completeShowing('sh1', 'tenant_did_not_attend', 'x', superAdmin, db),
    ]) {
      expect(isPermissionDenied(await rejects(run()))).toBe(true);
    }
  });

  it('the owning advisor who is NOT the executor is refused; an intake agent never executes', async () => {
    const { db } = stubDb(facts({ executorId: 'sa' }));
    expect(isPermissionDenied(await rejects(startShowing('sh1', 9, 38, advisor, db)))).toBe(true);
    expect(isPermissionDenied(await rejects(completeShowing('sh1', 'interested', null, advisor, db)))).toBe(true);
    expect(isPermissionDenied(await rejects(startShowing('sh1', 9, 38, intake, db)))).toBe(true);
  });

  it('a malformed OTP and an unknown outcome are refused as invalid_input before anything is loaded', async () => {
    const { db } = stubDb(facts());
    expect(await rejects(verifyShowingCode('sh1', '12345', advisor, db))).toMatchObject({ code: 'invalid_input' });
    expect(await rejects(verifyShowingCode('sh1', 'abcdef', advisor, db))).toMatchObject({ code: 'invalid_input' });
    expect(await rejects(completeShowing('sh1', 'sold' as never, null, advisor, db))).toMatchObject({ code: 'invalid_input' });
  });

  it('a missing showing is showing_not_found', async () => {
    const db = { showingRequest: { findUnique: async () => null } } as never;
    expect(await rejects(startShowing('nope', null, null, advisor, db))).toMatchObject({ code: 'showing_not_found' });
  });
});

describe('cancelShowing — who may say what', () => {
  it('the owning advisor, a SubCity Admin in scope and a City Admin may cancel for any staff reason', async () => {
    for (const actor of [advisor, subAdmin, cityAdmin, superAdmin, intake]) {
      const { db, executeRaw } = stubDb(facts({ executorId: 'someone-else' }));
      await cancelShowing('sh1', 'executor_unavailable', null, actor, db);
      expect(executeRaw, actor.role).toHaveBeenCalledTimes(1);
    }
  });

  it('an intake agent outside the city is refused', async () => {
    const { db } = stubDb(facts({ executorId: 'someone-else' }));
    expect(isPermissionDenied(await rejects(cancelShowing('sh1', 'executor_unavailable', null, farIntake, db)))).toBe(true);
  });

  it('an executor who is only the executor may record owner_cancelled and nothing else', async () => {
    const { db, executeRaw } = stubDb(facts({ executorId: 'br', currentAdvisorId: 'adv' }));
    await cancelShowing('sh1', 'owner_cancelled', 'owner called it off', broker, db);
    expect(executeRaw).toHaveBeenCalledTimes(1);

    const e = await rejects(cancelShowing('sh1', 'executor_unavailable', null, broker, db));
    expect(isDomainError(e) && e.code).toBe('forbidden');
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('an executor who is also the owning advisor is not narrowed', async () => {
    const { db, executeRaw } = stubDb(facts({ executorId: 'adv', currentAdvisorId: 'adv' }));
    await cancelShowing('sh1', 'executor_unavailable', null, advisor, db);
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('a system reason cannot be chosen, and an advisor who does not own it is refused', async () => {
    const { db } = stubDb(facts());
    expect(await rejects(cancelShowing('sh1', 'bypassed' as never, null, advisor, db))).toMatchObject({ code: 'invalid_input' });
    expect(isPermissionDenied(await rejects(cancelShowing('sh1', 'executor_unavailable', null, otherAdvisor, db)))).toBe(true);
  });

  it('refuses a customer who picks a reason other than customer_cancelled, and lets them cancel before the start', async () => {
    const customer: Actor = { id: 'cust', role: 'tenant', assignmentStatus: 'active' };
    const { db, executeRaw } = stubDb(facts());
    expect(await rejects(cancelShowing('sh1', 'owner_cancelled', null, customer, db))).toMatchObject({ code: 'forbidden' });
    await cancelShowing('sh1', 'customer_cancelled', null, customer, db);
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('a customer cannot cancel once the visit is in progress (the matrix cell is "before start")', async () => {
    const customer: Actor = { id: 'cust', role: 'tenant', assignmentStatus: 'active' };
    const { db } = stubDb(facts({ status: 'in_progress' }));
    expect(isPermissionDenied(await rejects(cancelShowing('sh1', 'customer_cancelled', null, customer, db)))).toBe(true);
  });
});

describe('rescheduleShowing', () => {
  const NEW_SLOT = '2999-06-01#3';

  it('lets the booker (owning advisor, intake in scope) and the executor, whatever their role, move it', async () => {
    for (const [actor, executorId] of [
      [advisor, 'sa'],
      [intake, 'sa'],
      [subAdmin, 'sa'],
      [broker, 'br'],
      [cityAdmin, 'ca'],
    ] as const) {
      const { db, executeRaw } = stubDb(facts({ executorId, scheduledAt: new Date('2999-06-01T09:00:00Z') }));
      const r = await rescheduleShowing('sh1', NEW_SLOT, actor, db);
      expect(r.scheduledAt, actor.role).toBe('2999-06-01T14:00:00.000Z');
      expect(executeRaw, actor.role).toHaveBeenCalledTimes(1);
    }
  });

  it('refuses an advisor who neither owns the requirement nor conducts the showing, and an intake agent out of scope', async () => {
    const { db, executeRaw } = stubDb(facts({ executorId: 'sa' }));
    expect(isPermissionDenied(await rejects(rescheduleShowing('sh1', NEW_SLOT, otherAdvisor, db)))).toBe(true);
    expect(isPermissionDenied(await rejects(rescheduleShowing('sh1', NEW_SLOT, farIntake, db)))).toBe(true);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('refuses a slot in the past and the slot it already holds', async () => {
    const { db } = stubDb(facts({ scheduledAt: new Date('2999-06-01T14:00:00Z') }));
    expect(await rejects(rescheduleShowing('sh1', '2001-01-01#2', advisor, db))).toMatchObject({ code: 'slot_in_past' });
    expect(await rejects(rescheduleShowing('sh1', NEW_SLOT, advisor, db))).toMatchObject({ code: 'invalid_input' });
  });

  it('owes the customer an SMS, and the executor one only when someone else moved it', async () => {
    const byBooker = stubDb(facts({ executorId: 'sa' }));
    const moved = await rescheduleShowing('sh1', NEW_SLOT, advisor, byBooker.db);
    expect(moved.sms).toMatchObject({ customerPhone: '+251911000001', executorPhone: '+251911000002' });
    expect(moved.sms.vars).toMatchObject({ listing_title: 'Bole 2BR', code: '123456', when: 'Sat, Jun 1, 14:00–17:00' });

    const byExecutor = stubDb(facts({ executorId: 'sa' }));
    const own = await rescheduleShowing('sh1', NEW_SLOT, subAdmin, byExecutor.db);
    expect(own.sms.executorPhone).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// bookShowing's preconditions
// ---------------------------------------------------------------------------

const FUTURE_KEY = '2999-06-01#2';

function bookDb(over: {
  requirement?: Record<string, unknown>;
  listing?: Record<string, unknown> | null;
  candidates?: Array<{ profile_id: string; kind: string; tier: number; is_default: boolean; fallback_reason: string | null }>;
  customer?: Record<string, unknown> | null;
  createError?: unknown;
} = {}) {
  const created: Record<string, unknown>[] = [];
  const db = {
    propertyRequirement: {
      findUnique: vi.fn(async () => ({
        id: 'r1',
        customer_id: 'cu1',
        status: 'active',
        city_id: 'c1',
        primary_sub_city_id: 's1',
        current_advisor_id: 'adv',
        purpose: 'rent',
        qualified_at: new Date(),
        merged_into_id: null,
        customer: { profile_id: 'cust' },
        ...over.requirement,
      })),
    },
    listing: {
      findUnique: vi.fn(async () =>
        over.listing === null
          ? null
          : { id: 'l1', title: 'Bole 2BR', status: 'active', is_public: true, is_high_value: true, deleted_at: null, ...over.listing },
      ),
    },
    $queryRaw: vi.fn(async () =>
      over.candidates ?? [
        { profile_id: 'adv', kind: 'current_advisor', tier: 0, is_default: false, fallback_reason: null },
        { profile_id: 'sa', kind: 'subcity_admin', tier: 2, is_default: true, fallback_reason: 'Premium Broker blocked by City Admin' },
        { profile_id: 'br', kind: 'premium_broker', tier: 1, is_default: false, fallback_reason: null },
      ],
    ),
    customer: {
      findUnique: vi.fn(async () =>
        over.customer === null
          ? null
          : { full_name: 'Abebe Kebede', profile: { id: 'cust', phone_number: '+251911000001' }, ...over.customer },
      ),
    },
    showingRequest: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        if (over.createError) throw over.createError;
        created.push(args.data);
        return { id: 'new-showing' };
      }),
    },
    calendarSlot: { create: vi.fn(async () => ({ id: 'slot1' })) },
    requirementListing: { upsert: vi.fn(async () => ({})) },
    profile: {
      findUnique: vi.fn(async (args: { where: { id: string } }) =>
        args.where.id === 'adv' ? { full_name: 'Alem Advisor' } : { full_name: 'Sara Admin', phone_number: '+251911000002' },
      ),
    },
    auditLog: { create: vi.fn(async () => ({})) },
    inAppNotification: { createMany: vi.fn(async () => ({ count: 0 })) },
  };
  return { db: db as never, raw: db, created };
}

describe('bookShowing', () => {
  it('books: confirmed status, OTP, requested_by = the actor, a slot on the executor’s calendar, a shortlist upsert', async () => {
    const { db, raw, created } = bookDb();
    const r = await bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, db);

    expect(r.showingId).toBe('new-showing');
    expect(r.when).toContain('09:00–12:00');
    expect(created[0]).toMatchObject({
      listing_id: 'l1',
      client_id: 'cust',
      customer_id: 'cu1',
      requirement_id: 'r1',
      requested_by_id: 'adv',
      assigned_rep_id: 'sa',
      assigned_subcity_admin_id: 'sa', // legacy role FK kept in step (Phase 1.7 deviation 11)
      status: 'scheduled',
      status_v2: 'confirmed',
    });
    expect(String(created[0].verification_code)).toMatch(/^\d{6}$/);
    expect(raw.calendarSlot.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ owner_id: 'sa', slot_type: 'showing_scheduled', showing_request_id: 'new-showing' }),
    });
    expect(raw.requirementListing.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ source: 'showing', status: 'interested', added_by_id: 'adv' }),
        update: { status: 'interested' },
      }),
    );
    // The SMS the action sends post-commit.
    expect(r.sms).toMatchObject({ customerPhone: '+251911000001', executorPhone: '+251911000002', executorId: 'sa' });
    expect(r.sms.vars).toMatchObject({ listing_title: 'Bole 2BR', tenant_name: 'Abebe Kebede', advisor_name: 'Alem Advisor' });
    // Never the requirement.
    expect((raw as unknown as Record<string, unknown>).propertyRequirement).not.toHaveProperty('update');
  });

  it('notifies the customer and the executor, and the advisor only when they are neither the actor nor the executor', async () => {
    const delegated = bookDb();
    await bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, delegated.db);
    const calls = (delegated.raw.inAppNotification.createMany.mock.calls as unknown as Array<[{ data: Array<{ recipient_id: string }> }]>);
    expect(calls[0][0].data.map((n) => n.recipient_id).sort()).toEqual(['cust', 'sa']);

    const byAdmin = bookDb();
    await bookShowing('r1', 'l1', 'sa', FUTURE_KEY, intake, byAdmin.db);
    const adminCalls = (byAdmin.raw.inAppNotification.createMany.mock.calls as unknown as Array<[{ data: Array<{ recipient_id: string }> }]>);
    expect(adminCalls[0][0].data.map((n) => n.recipient_id).sort()).toEqual(['adv', 'cust', 'sa']);

    const self = bookDb();
    await bookShowing('r1', 'l1', 'adv', FUTURE_KEY, advisor, self.db);
    const selfCalls = (self.raw.inAppNotification.createMany.mock.calls as unknown as Array<[{ data: Array<{ recipient_id: string }> }]>);
    // The advisor attends their own showing: no self-notification.
    expect(selfCalls[0][0].data.map((n) => n.recipient_id)).toEqual(['cust']);
  });

  it('a broker executor is mirrored into the legacy assigned_broker_id', async () => {
    const { db, created } = bookDb();
    await bookShowing('r1', 'l1', 'br', FUTURE_KEY, advisor, db);
    expect(created[0]).toMatchObject({ assigned_rep_id: 'br', assigned_broker_id: 'br' });
    expect(created[0]).not.toHaveProperty('assigned_subcity_admin_id');
  });

  it('only the owning advisor or intake in scope may book', async () => {
    for (const actor of [otherAdvisor, farIntake, subAdmin, cityAdmin, broker]) {
      const { db } = bookDb();
      expect(isPermissionDenied(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, actor, db))), actor.role).toBe(true);
    }
    for (const actor of [advisor, intake, superAdmin]) {
      const { db } = bookDb();
      await bookShowing('r1', 'l1', 'sa', FUTURE_KEY, actor, db);
    }
  });

  it('refuses a requirement that is not active or paused', async () => {
    for (const status of ['new', 'qualifying', 'fulfilled', 'cancelled', 'expired']) {
      const { db } = bookDb({ requirement: { status } });
      const e = await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, superAdmin, db));
      expect(e, status).toMatchObject({ code: 'requirement_not_active' });
    }
    const { db } = bookDb({ requirement: { status: 'paused' } });
    await bookShowing('r1', 'l1', 'sa', FUTURE_KEY, superAdmin, db);
  });

  it('refuses a slot in the past and a malformed slot', async () => {
    const { db } = bookDb();
    expect(await rejects(bookShowing('r1', 'l1', 'sa', '2001-01-01#2', advisor, db))).toMatchObject({ code: 'slot_in_past' });
    expect(await rejects(bookShowing('r1', 'l1', 'sa', 'tomorrow', advisor, db))).toMatchObject({ code: 'invalid_input' });
  });

  it('refuses a listing that is missing, closed, private or not managed', async () => {
    expect(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, bookDb({ listing: null }).db))).toMatchObject({ code: 'listing_not_found' });
    expect(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, bookDb({ listing: { deleted_at: new Date() } }).db))).toMatchObject({ code: 'listing_not_found' });
    expect(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, bookDb({ listing: { status: 'rented' } }).db))).toMatchObject({ code: 'listing_not_active' });
    expect(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, bookDb({ listing: { is_public: false } }).db))).toMatchObject({ code: 'listing_not_active' });
    expect(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, bookDb({ listing: { is_high_value: false } }).db))).toMatchObject({ code: 'listing_not_managed' });
  });

  it('an executor outside the candidate pool -> executor_not_eligible, and nothing is written', async () => {
    const { db, raw } = bookDb();
    for (const outsider of ['stranger', 'su', 'cust']) {
      expect(await rejects(bookShowing('r1', 'l1', outsider, FUTURE_KEY, advisor, db))).toMatchObject({ code: 'executor_not_eligible' });
    }
    expect(raw.showingRequest.create).not.toHaveBeenCalled();
    expect(raw.calendarSlot.create).not.toHaveBeenCalled();
  });

  it('a customer with no Gezalink account -> customer_not_registered (client_id is NOT NULL, the OTP needs a phone)', async () => {
    const noProfile = bookDb({ customer: { profile: null } });
    expect(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, noProfile.db))).toMatchObject({ code: 'customer_not_registered' });
    const gone = bookDb({ customer: null });
    expect(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, gone.db))).toMatchObject({ code: 'customer_not_registered' });
  });

  it('the unique (owner, start) index -> slot_taken', async () => {
    const { Prisma } = await import('@Gezalink/database');
    const dup = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
    const { db } = bookDb({ createError: dup });
    const e = await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, db));
    expect(e).toBeInstanceOf(DomainError);
    expect(e).toMatchObject({ code: 'slot_taken' });
  });

  it('re-validates the executor against the candidate pool at confirm time (a block between picker and confirm)', async () => {
    // Same executor, but the pool no longer includes them.
    const { db } = bookDb({ candidates: [{ profile_id: 'adv', kind: 'current_advisor', tier: 0, is_default: false, fallback_reason: null }] });
    expect(await rejects(bookShowing('r1', 'l1', 'sa', FUTURE_KEY, advisor, db))).toMatchObject({ code: 'executor_not_eligible' });
  });
});
