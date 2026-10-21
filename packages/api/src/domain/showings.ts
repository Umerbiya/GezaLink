/**
 * Showings — one booking path, one completion path (implementation plan Stage 2,
 * Phase 2.6).
 *
 *
 * ---------------------------------------------------------------------------
 * The three rules (stage-2.md §2.6, `workflow_diagnosis.md` D6)
 * ---------------------------------------------------------------------------
 * 1. **Execution is an assignment, not a role.** Start, OTP verification,
 *    completion, no-show and outcome are allowed iff `actor = showing.executor`.
 *    The role only decides eligibility to *be* assigned. `super_admin` is never an
 *    implicit executor: it may cancel or reassign, and nothing else. The matrix
 *    says so (`showing.start … NEVER`), and the SQL says so
 *    (`_require_showing_executor` → `not_executor`) — this file checks first so a
 *    refusal is a clean `FORBIDDEN`, but it is the SQL that cannot be bypassed.
 * 2. **Requirement ownership never moves because of a showing.** Nothing in this
 *    file writes `property_requirements`. `_assign_showing_executor` does not
 *    either (Phase 1.7), and `showing-executor.db.test.ts` pins it.
 * 3. **A showing outcome never changes requirement status.** It lands on the
 *    shortlist row (`interested` / `rejected`) and, for `needs_follow_up`, on a
 *    follow-up for the advisor. The requirement stays `active`.
 *
 * ---------------------------------------------------------------------------
 * One completion implementation
 * ---------------------------------------------------------------------------
 * `startShowing`, `verifyShowingCode`, `completeShowing` and `markNoShow` call
 * the *same* SQL functions partner-app calls (`start_broker_showing`,
 * `verify_broker_showing_code`, `complete_broker_showing`) through
 * `callRpcAs(actor)`, so `auth.uid()` is the actor and `_require_showing_executor`
 * authorizes in SQL. Reschedule and cancel share `_reschedule_showing` /
 * `_cancel_showing` the same way, called as `service_role` with the actor id
 * explicit (Stage 2 architecture rule 2).
 *
 * Booking is the one write that is Prisma, not SQL: it is a portal-only action
 * (the mobile apps have no booking RPC after D2), it creates the row rather than
 * transitioning one, and it needs the OTP, the slot and the shortlist upsert in
 * one transaction. Its initial `status = 'confirmed'` is an INSERT, which the
 * transition guard (BEFORE UPDATE) does not govern.
 *
 * Domain modules carry no `'use server'` and cannot import `notifications.ts`
 * (it pulls in `next/cache`), so in-app notifications are written here with
 * Prisma inside the transaction, and the SMS the booking sends is *returned*
 * (`BookShowingResult.sms`) for the action layer to dispatch post-commit.
 */

import { randomInt } from 'node:crypto';

import { prisma, Prisma, type ShowingCancelReason, type ShowingStatus } from '@Gezalink/database';

import { DAY_SLOTS, SLOT_INDEXES, decodeSlotKey, encodeSlotKey, slotBounds, type SlotIndex } from '../calendar-slots';
import { callRpcAs } from '../rpc-core';
import { getCurrentSystemConfig } from '../system-config-core';
import { findAgreementEntry, type AgreementEntry } from './agreement-capture';
import { type Db } from './customers';
import { isListingDiscoverable } from '../listing-visibility';
import { DomainError } from './errors';
import { assertCan, can, couldAct, type Actor, type ResourceScope, type ShowingStatusValue } from './permissions';
import { requirementFacts, requirementScopeOf } from './requirements';

function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx), { timeout: 20_000 });
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** The outcomes `complete_broker_showing` accepts (the old strings, unchanged). */
export const SHOWING_OUTCOMES = [
  'interested',
  'not_interested',
  'needs_follow_up',
  'owner_cancelled',
  'tenant_did_not_attend',
] as const;
export type ShowingOutcomeInput = (typeof SHOWING_OUTCOMES)[number];

export function isShowingOutcome(v: unknown): v is ShowingOutcomeInput {
  return (SHOWING_OUTCOMES as readonly string[]).includes(v as string);
}

/**
 * The cancel reasons a *person* may choose. `listing_unavailable`,
 * `requirement_closed` and `bypassed` are written by the system paths that own
 * them (Phase 2.9's cascade, `flagBypass`), never picked from a form.
 */
export const STAFF_CANCEL_REASONS = ['customer_cancelled', 'owner_cancelled', 'executor_unavailable'] as const;
export type StaffCancelReason = (typeof STAFF_CANCEL_REASONS)[number];

export function isStaffCancelReason(v: unknown): v is StaffCancelReason {
  return (STAFF_CANCEL_REASONS as readonly string[]).includes(v as string);
}

/** How far ahead a showing can be booked. */
export const SCHEDULE_HORIZON_DAYS = 14;

/** The statuses a showing can still be moved, reassigned or cancelled in. */
const BEFORE_START: readonly ShowingStatus[] = ['requested', 'confirmed'];

// ---------------------------------------------------------------------------
// Facts + scope
// ---------------------------------------------------------------------------

export interface ShowingFacts {
  id: string;
  status: ShowingStatus | null;
  listingId: string;
  listingTitle: string;
  cityId: string;
  subCityId: string;
  listingResponderId: string | null;
  requirementId: string | null;
  customerId: string | null;
  /** The customer's profile — `customers.profile_id`, else the legacy `client_id`. */
  customerProfileId: string | null;
  executorId: string | null;
  currentAdvisorId: string | null;
  requirementStatus: ShowingRequirementStatus | null;
  scheduledAt: Date | null;
  codeVerified: boolean;
}

type ShowingRequirementStatus = NonNullable<ResourceScope['requirementStatus']>;

const SHOWING_FACT_SELECT = {
  id: true,
  status: true,
  listing_id: true,
  customer_id: true,
  requirement_id: true,
  executor_id: true,
  scheduled_at: true,
  code_verified_at: true,
  listing: {
    select: { title: true, sub_city_id: true, local_broker_id: true, owner_id: true, sub_city: { select: { city_id: true } } },
  },
  customer: { select: { profile_id: true } },
  requirement: { select: { status: true, current_advisor_id: true } },
} satisfies Prisma.ShowingRequestSelect;

/** Load a showing's authorization facts, or raise `showing_not_found`. */
export async function showingFacts(db: Db, showingId: string): Promise<ShowingFacts> {
  const row = await db.showingRequest.findUnique({ where: { id: showingId }, select: SHOWING_FACT_SELECT });
  if (!row) throw new DomainError('showing_not_found');
  return {
    id: row.id,
    status: row.status,
    listingId: row.listing_id,
    listingTitle: row.listing.title,
    cityId: row.listing.sub_city.city_id,
    subCityId: row.listing.sub_city_id,
    listingResponderId: row.listing.local_broker_id ?? row.listing.owner_id,
    requirementId: row.requirement_id,
    customerId: row.customer_id,
    customerProfileId: row.customer?.profile_id ?? null,
    executorId: row.executor_id,
    currentAdvisorId: row.requirement?.current_advisor_id ?? null,
    requirementStatus: (row.requirement?.status as ShowingRequirementStatus | undefined) ?? null,
    scheduledAt: row.scheduled_at,
    codeVerified: row.code_verified_at !== null,
  };
}

/** The `ResourceScope` a showing is judged by. */
export function showingScopeOf(f: ShowingFacts): ResourceScope {
  return {
    cityId: f.cityId,
    subCityId: f.subCityId,
    currentAdvisorId: f.currentAdvisorId,
    requirementStatus: f.requirementStatus,
    listingResponderId: f.listingResponderId,
    customerProfileId: f.customerProfileId,
    executorId: f.executorId,
    showingStatus: f.status as ShowingStatusValue | null,
  };
}

// ---------------------------------------------------------------------------
// Calendar synthesis (from scheduling.ts, which this phase merges)
// ---------------------------------------------------------------------------

/**
 * Availability is IMPLICIT: the four fixed daily slots are available unless the
 * executor has a block (`personal_time` / `company_activity`) or a booking
 * (`showing_scheduled`) on them. Nothing ever materializes an available row; the
 * booking INSERT is race-guarded by `uq_calendar_slot_owner_start`.
 */
export type SlotState = 'available' | 'showing_scheduled' | 'personal_time' | 'company_activity';

export interface SchedulingSlot {
  /** `YYYY-MM-DD#index` — a synthesized available slot has no row until booked. */
  key: string;
  date: string;
  index: number;
  startAt: string;
  endAt: string;
  state: SlotState;
  /** `state === 'available'`. */
  schedulable: boolean;
}

function utcDateStr(offsetDays: number, from: Date): string {
  const d = new Date(from);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/**
 * The executor's full calendar over the booking horizon: every fixed daily slot
 * in the future with its live state. Past slots on today are dropped. The 🔴/🟡/🔵
 * states are returned too so the booker sees the whole day.
 */
export async function synthesizeCalendar(db: Db, ownerId: string, now: Date = new Date()): Promise<SchedulingSlot[]> {
  const windowEnd = new Date(now);
  windowEnd.setUTCDate(windowEnd.getUTCDate() + SCHEDULE_HORIZON_DAYS + 1);

  const rows = await db.calendarSlot.findMany({
    where: { owner_id: ownerId, start_at: { gte: now, lt: windowEnd } },
    select: { start_at: true, slot_type: true },
  });
  const stateByStart = new Map<number, SlotState>();
  for (const r of rows) stateByStart.set(r.start_at.getTime(), r.slot_type as SlotState);

  const out: SchedulingSlot[] = [];
  for (let day = 0; day <= SCHEDULE_HORIZON_DAYS; day++) {
    const date = utcDateStr(day, now);
    for (const index of SLOT_INDEXES) {
      const { start, end } = slotBounds(date, index);
      if (start <= now) continue;
      const state = stateByStart.get(start.getTime()) ?? 'available';
      out.push({
        key: encodeSlotKey(date, index),
        date,
        index,
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        state,
        schedulable: state === 'available',
      });
    }
  }
  return out;
}

/** "Fri, Jul 18, 14:00–17:00" for a slot. */
export function formatSlotWhen(date: string, index: SlotIndex): string {
  const def = DAY_SLOTS.find((s) => s.index === index);
  const pretty = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return def ? `${pretty}, ${def.start}–${def.end}` : pretty;
}

/** Decode a slot key to its bounds, refusing a malformed key and a slot in the past. */
export function futureSlot(slotKey: string, now: Date = new Date()): { start: Date; end: Date; date: string; index: SlotIndex } {
  const decoded = decodeSlotKey(slotKey);
  if (!decoded) throw new DomainError('invalid_input', { detail: 'slot key' });
  const { start, end } = slotBounds(decoded.date, decoded.index);
  if (start <= now) throw new DomainError('slot_in_past');
  return { start, end, ...decoded };
}

// ---------------------------------------------------------------------------
// Executor candidates (D6)
// ---------------------------------------------------------------------------

export interface ExecutorCandidate {
  profileId: string;
  name: string;
  /** `current_advisor` | `premium_broker` | `subcity_admin` | `city_admin` | `cover_advisor` */
  kind: string;
  tier: number;
  /** The delegate the cascade would choose. */
  isDefault: boolean;
  /** "Premium Broker blocked by City Admin" — the chip the booker sees. */
  fallbackReason: string | null;
  /** "I'll attend". */
  isSelf: boolean;
}

interface CandidateRow {
  profile_id: string;
  kind: string;
  tier: number;
  is_default: boolean;
  fallback_reason: string | null;
}

async function rawCandidates(db: Db, requirementId: string | null, listingId: string): Promise<CandidateRow[]> {
  return db.$queryRaw<CandidateRow[]>`
    SELECT profile_id, kind, tier, is_default, fallback_reason
      FROM public._executor_candidates(${requirementId}::uuid, ${listingId}::uuid)`;
}

/**
 * The pool a booker chooses the executor from: the current advisor ("I'll
 * attend"), the cascade's default delegate (with its fallback reason), other
 * eligible delegates, and cover advisors. One row per person.
 *
 * Authorized as `showing.book` **or** `showing.assign_executor`: the people who
 * pick an executor at booking time and the admins who re-pick one before the
 * start both need the list.
 */
export async function getExecutorCandidates(
  requirementId: string,
  listingId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<ExecutorCandidate[]> {
  const facts = await requirementFacts(db, requirementId);
  const scope = requirementScopeOf(facts);
  if (!can(actor, 'showing.book', scope) && !can(actor, 'showing.assign_executor', scope)) {
    assertCan(actor, 'showing.book', scope);
  }
  const rows = await rawCandidates(db, requirementId, listingId);
  const names = await db.profile.findMany({
    where: { id: { in: rows.map((r) => r.profile_id) } },
    select: { id: true, full_name: true },
  });
  const nameOf = new Map(names.map((n) => [n.id, n.full_name]));
  return rows.map((r) => ({
    profileId: r.profile_id,
    name: nameOf.get(r.profile_id) ?? 'Unknown',
    kind: r.kind,
    tier: r.tier,
    isDefault: r.is_default,
    fallbackReason: r.fallback_reason,
    isSelf: r.profile_id === actor.id,
  }));
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

export interface BookingContext {
  requirementId: string;
  listingId: string;
  listingTitle: string;
  executor: { id: string; name: string; kind: string; fallbackReason: string | null };
  slots: SchedulingSlot[];
}

/**
 * The slots on the **chosen executor's** calendar. The executor must be in the
 * candidate pool (`executor_not_eligible`) — the picker offers only candidates,
 * but a stale or hand-built request must not read an arbitrary person's calendar.
 */
export async function getBookingContext(
  requirementId: string,
  listingId: string,
  executorId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<BookingContext> {
  const facts = await requirementFacts(db, requirementId);
  assertCan(actor, 'showing.book', requirementScopeOf(facts));

  const listing = await db.listing.findUnique({ where: { id: listingId }, select: { id: true, title: true, deleted_at: true } });
  if (!listing || listing.deleted_at) throw new DomainError('listing_not_found');

  const candidate = (await rawCandidates(db, requirementId, listingId)).find((c) => c.profile_id === executorId);
  if (!candidate) throw new DomainError('executor_not_eligible');
  const profile = await db.profile.findUnique({ where: { id: executorId }, select: { full_name: true } });

  return {
    requirementId,
    listingId,
    listingTitle: listing.title,
    executor: {
      id: executorId,
      name: profile?.full_name ?? 'Unknown',
      kind: candidate.kind,
      fallbackReason: candidate.fallback_reason,
    },
    slots: await synthesizeCalendar(db, executorId),
  };
}

/** The SMS the booking owes the customer and the executor, for the action to send post-commit. */
export interface BookingSms {
  customerPhone: string | null;
  executorPhone: string | null;
  executorId: string;
  vars: { listing_title: string; when: string; code: string; tenant_name: string; advisor_name: string };
}

export interface BookShowingResult {
  showingId: string;
  scheduledAt: string;
  when: string;
  sms: BookingSms;
}

/**
 * Book a showing of `listingId` for the requirement, executed by `executorId`.
 *
 * Preconditions, each a distinct bare code:
 * - `requirement_not_active` — only `active` / `paused` briefs book showings;
 * - `listing_not_active` / `listing_not_managed` / `listing_not_found`;
 * - `executor_not_eligible` — re-validated *here*, inside the write transaction,
 *   so a block applied between the picker and the confirm is caught (today's
 *   double resolution, §4.5);
 * - `customer_not_registered` — `showing_requests.client_id` is NOT NULL, so the
 *   customer needs a Gezalink account for the OTP to reach them;
 * - `slot_in_past` / `slot_taken` (the unique `(owner_id, start_at)` index).
 *
 * Writes: the showing (`status = 'confirmed'`, OTP minted, `requested_by_id =
 * actor`), the calendar slot on the executor's calendar, a shortlist upsert
 * (`source = 'showing'`, `status = 'interested'`) and an audit row. **Never the
 * requirement.** In-app notifications go to the customer, to the executor when it
 * is not the actor, and to the advisor when it is neither.
 */
export async function bookShowing(
  requirementId: string,
  listingId: string,
  executorId: string,
  slotKey: string,
  actor: Actor,
  db?: Db,
): Promise<BookShowingResult> {
  return inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    assertCan(actor, 'showing.book', requirementScopeOf(facts));
    if (facts.status !== 'active' && facts.status !== 'paused') {
      throw new DomainError('requirement_not_active', { detail: `requirement ${requirementId} is ${facts.status}` });
    }

    const slot = futureSlot(slotKey);

    const listing = await tx.listing.findUnique({
      where: { id: listingId },
      select: { id: true, title: true, status: true, is_public: true, is_high_value: true, deleted_at: true },
    });
    if (!listing || listing.deleted_at) throw new DomainError('listing_not_found');
    if (!isListingDiscoverable(listing)) {
      throw new DomainError('listing_not_active', { detail: `listing ${listing.id} is ${listing.status}` });
    }
    if (!listing.is_high_value) {
      throw new DomainError('listing_not_managed', { detail: `listing ${listing.id} is not a managed listing` });
    }

    const candidate = (await rawCandidates(tx, requirementId, listingId)).find((c) => c.profile_id === executorId);
    if (!candidate) throw new DomainError('executor_not_eligible', { detail: `profile ${executorId}` });

    const customer = await tx.customer.findUnique({
      where: { id: facts.customerId },
      select: { full_name: true, profile: { select: { id: true, phone_number: true } } },
    });
    if (!customer?.profile) throw new DomainError('customer_not_registered');

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');

    let showingId: string;
    try {
      const showing = await tx.showingRequest.create({
        data: {
          listing_id: listingId,
          customer_id: facts.customerId,
          requirement_id: requirementId,
          requested_by_id: actor.id,
          executor_id: executorId,
          status: 'confirmed',
          verification_code: code,
          code_generated_at: new Date(),
          scheduled_at: slot.start,
        },
        select: { id: true },
      });
      showingId = showing.id;
      await tx.calendarSlot.create({
        data: {
          owner_id: executorId,
          slot_type: 'showing_scheduled',
          start_at: slot.start,
          end_at: slot.end,
          showing_request_id: showingId,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new DomainError('slot_taken');
      throw e;
    }

    // Shortlist: the listing is now in front of the customer.
    await tx.requirementListing.upsert({
      where: { requirement_id_listing_id: { requirement_id: requirementId, listing_id: listingId } },
      create: {
        requirement_id: requirementId,
        listing_id: listingId,
        status: 'interested',
        source: 'showing',
        added_by_id: actor.id,
      },
      update: { status: 'interested' },
    });

    const when = formatSlotWhen(slot.date, slot.index);
    const executor = await tx.profile.findUnique({ where: { id: executorId }, select: { full_name: true, phone_number: true } });
    const advisor = facts.currentAdvisorId
      ? await tx.profile.findUnique({ where: { id: facts.currentAdvisorId }, select: { full_name: true } })
      : null;

    await tx.auditLog.create({
      data: {
        action: 'showing_scheduled',
        entity_type: 'showing_request',
        entity_id: showingId,
        actor_id: actor.id,
        new_value: {
          requirement_id: requirementId,
          executor_id: executorId,
          executor_kind: candidate.kind,
          scheduled_at: slot.start.toISOString(),
          is_fallback: candidate.fallback_reason !== null,
        },
        note: candidate.fallback_reason ? `Showing booked (fallback: ${candidate.fallback_reason})` : 'Showing booked',
      },
    });

    const notifications: Prisma.InAppNotificationCreateManyInput[] = [
      {
        recipient_id: customer.profile.id,
        template_id: 'showing_scheduled_tenant',
        payload: { showing_id: showingId, code },
        title: 'Showing booked',
        body: `Your showing of "${listing.title}" is booked for ${when}. Your code is ${code}.`,
        deep_link: '/applications',
      },
    ];
    if (executorId !== actor.id) {
      notifications.push({
        recipient_id: executorId,
        template_id: 'showing_scheduled_rep',
        payload: { showing_id: showingId },
        title: 'New showing assigned',
        body: `A showing for "${listing.title}" is scheduled for ${when}.`,
        deep_link: '/admin/schedule',
      });
    }
    if (facts.currentAdvisorId && facts.currentAdvisorId !== actor.id && facts.currentAdvisorId !== executorId) {
      notifications.push({
        recipient_id: facts.currentAdvisorId,
        template_id: 'showing_scheduled_advisor',
        payload: { showing_id: showingId, requirement_id: requirementId },
        title: 'Showing booked for your customer',
        body: `A showing of "${listing.title}" was booked for ${when}.`,
        deep_link: null,
      });
    }
    await tx.inAppNotification.createMany({ data: notifications });

    return {
      showingId,
      scheduledAt: slot.start.toISOString(),
      when,
      sms: {
        customerPhone: customer.profile.phone_number ?? null,
        executorPhone: executor?.phone_number ?? null,
        executorId,
        vars: {
          listing_title: listing.title,
          when,
          code,
          tenant_name: customer.full_name ?? '',
          advisor_name: advisor?.full_name ?? '',
        },
      },
    };
  });
}

// ---------------------------------------------------------------------------
// Reassign / reschedule / cancel
// ---------------------------------------------------------------------------

export interface ReassignExecutorResult {
  showingId: string;
  executorId: string;
}

/**
 * Change who conducts a showing, before it starts. `_assign_showing_executor`
 * enforces the two things that cannot be decided here: the new executor is a
 * candidate (`executor_not_eligible`) and the showing has not started
 * (`executor_frozen`). It moves the calendar slot to the new executor (and to
 * `slotKey`, if one is given), audits the change, notifies both parties, and
 * never touches the requirement.
 */
export async function reassignShowingExecutor(
  showingId: string,
  executorId: string,
  slotKey: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<ReassignExecutorResult> {
  return inTx(db, async (tx) => {
    const facts = await showingFacts(tx, showingId);
    assertCan(actor, 'showing.assign_executor', showingScopeOf(facts));

    const start = slotKey ? futureSlot(slotKey).start : null;
    await tx.$executeRaw`
      SELECT public._assign_showing_executor(${showingId}::uuid, ${executorId}::uuid, ${actor.id}::uuid, ${start}::timestamptz)`;
    return { showingId, executorId };
  });
}

/** The SMS a reschedule owes the customer and the executor, for the action to send post-commit. */
export interface RescheduleSms {
  customerPhone: string | null;
  /** Null when the executor made the move themselves. */
  executorPhone: string | null;
  vars: { listing_title: string; when: string; code: string; tenant_name: string };
}

export interface RescheduleShowingResult {
  showingId: string;
  scheduledAt: string;
  sms: RescheduleSms;
}

/**
 * Move a showing to a new slot, keeping the executor. The booker roles (the
 * advisor who owns the requirement, intake in scope) and the executor may all do
 * it — the matrix's `showing.reschedule` row — so the portal's "reschedule" and a
 * field user's "reschedule" are one function.
 */
export async function rescheduleShowing(
  showingId: string,
  slotKey: string,
  actor: Actor,
  db?: Db,
): Promise<RescheduleShowingResult> {
  return inTx(db, async (tx) => {
    const facts = await showingFacts(tx, showingId);
    assertCan(actor, 'showing.reschedule', showingScopeOf(facts));

    const slot = futureSlot(slotKey);
    if (facts.scheduledAt && facts.scheduledAt.getTime() === slot.start.getTime()) {
      throw new DomainError('invalid_input', { detail: 'that is the current slot' });
    }
    await tx.$executeRaw`SELECT public._reschedule_showing(${showingId}::uuid, ${slot.start}::timestamptz, ${actor.id}::uuid)`;

    const row = await tx.showingRequest.findUnique({
      where: { id: showingId },
      select: {
        verification_code: true,
        customer: { select: { full_name: true, profile: { select: { phone_number: true } } } },
        executor: { select: { phone_number: true } },
      },
    });
    return {
      showingId,
      scheduledAt: slot.start.toISOString(),
      sms: {
        customerPhone: row?.customer.profile?.phone_number ?? null,
        executorPhone: facts.executorId && facts.executorId !== actor.id ? (row?.executor?.phone_number ?? null) : null,
        vars: {
          listing_title: facts.listingTitle,
          when: formatSlotWhen(slot.date, slot.index),
          code: row?.verification_code ?? '',
          tenant_name: row?.customer.full_name ?? '',
        },
      },
    };
  });
}

/**
 * Cancel a showing before it starts (`showing_not_cancellable` once it has).
 *
 * `reason` is one a person may choose. An executor who is *only* the executor —
 * not the owning advisor, not in scope — may record `owner_cancelled` and nothing
 * else (the matrix cell's note: "cancel reason `owner_cancelled` only"), because
 * "the owner called off the visit" is the one thing the person standing at the
 * door knows. The customer cancels as themselves (`customer_cancelled`).
 */
export async function cancelShowing(
  showingId: string,
  reason: StaffCancelReason,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<{ showingId: string }> {
  if (!isStaffCancelReason(reason)) throw new DomainError('invalid_input', { detail: `cancel reason ${String(reason)}` });

  return inTx(db, async (tx) => {
    const facts = await showingFacts(tx, showingId);
    const scope = showingScopeOf(facts);
    assertCan(actor, 'showing.cancel', scope);

    const asExecutorOnly =
      facts.executorId === actor.id && !can(actor, 'showing.cancel', { ...scope, executorId: null });
    if (asExecutorOnly && reason !== 'owner_cancelled') {
      throw new DomainError('forbidden', { detail: 'an executor may only record owner_cancelled' });
    }
    if (facts.customerProfileId === actor.id && reason !== 'customer_cancelled') {
      throw new DomainError('forbidden', { detail: 'a customer cancels as customer_cancelled' });
    }

    await tx.$executeRaw`
      SELECT public._cancel_showing(${showingId}::uuid, ${reason}::"ShowingCancelReason", ${actor.id}::uuid, ${note?.trim() || null}::text)`;
    return { showingId };
  });
}

// ---------------------------------------------------------------------------
// Execution — the same SQL partner-app calls
// ---------------------------------------------------------------------------

const BARE_CODE = /^[a-z][a-z0-9_]{2,63}$/;

async function rpcAsActor<T>(actor: Actor, fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await callRpcAs<T>({ id: actor.id }, fn, args);
  if (res.error) {
    // The bare RAISE EXCEPTION text is API (CLAUDE.md): it passes through verbatim.
    if (BARE_CODE.test(res.error.message)) throw new DomainError(res.error.message);
    throw new Error(`[showings] ${fn} failed: ${res.error.message}`);
  }
  return res.data as T;
}

export interface StartShowingResult {
  startedAt: string | null;
  located: boolean;
  /** Absent on a repeat tap, which returns what was first recorded. */
  locationVerified: boolean | null;
  /** True only for the call that actually started it. */
  fresh: boolean;
}

/**
 * Start a showing: GPS, the soft geofence flag, `executed_by_id`, the transition
 * to `in_progress`, and the tenant's "your representative has arrived" notice.
 * Idempotent — a second tap returns the first start's evidence untouched.
 */
export async function startShowing(
  showingId: string,
  lat: number | null,
  lng: number | null,
  actor: Actor,
  db: Db = prisma,
): Promise<StartShowingResult> {
  const facts = await showingFacts(db, showingId);
  assertCan(actor, 'showing.start', showingScopeOf(facts));

  const r = await rpcAsActor<{ started_at: string | null; located: boolean; location_verified?: boolean; fresh?: boolean }>(
    actor,
    'start_broker_showing',
    {
      p_showing_id: { value: showingId, cast: 'uuid' },
      p_lat: { value: lat, cast: 'numeric' },
      p_lng: { value: lng, cast: 'numeric' },
    },
  );
  return {
    startedAt: r.started_at ?? null,
    located: r.located,
    locationVerified: r.location_verified ?? null,
    fresh: r.fresh ?? false,
  };
}

/** The tenant reads a 6-digit code aloud; the executor keys it. */
export async function verifyShowingCode(
  showingId: string,
  code: string,
  actor: Actor,
  db: Db = prisma,
): Promise<{ verified: true }> {
  const entered = (code ?? '').trim();
  if (!/^\d{6}$/.test(entered)) throw new DomainError('invalid_input', { detail: 'the code is six digits' });

  const facts = await showingFacts(db, showingId);
  assertCan(actor, 'showing.verify_otp', showingScopeOf(facts));

  await rpcAsActor(actor, 'verify_broker_showing_code', {
    p_showing_id: { value: showingId, cast: 'uuid' },
    p_code: { value: entered, cast: 'text' },
  });
  return { verified: true };
}

export interface CompleteShowingResult {
  outcome: ShowingOutcomeInput;
}

/**
 * Record the outcome. The SQL owns every rule — the code must be verified for
 * anything but a no-show, a no-show needs a reason, `owner_cancelled` cancels and
 * frees the slot, `interested` / `not_interested` write the shortlist verdict,
 * `needs_follow_up` creates the advisor's 24-hour follow-up — and writes **no**
 * requirement status.
 */
export async function completeShowing(
  showingId: string,
  outcome: ShowingOutcomeInput,
  note: string | null | undefined,
  actor: Actor,
  db: Db = prisma,
): Promise<CompleteShowingResult> {
  if (!isShowingOutcome(outcome)) throw new DomainError('invalid_input', { detail: `outcome ${String(outcome)}` });

  const facts = await showingFacts(db, showingId);
  assertCan(actor, outcome === 'tenant_did_not_attend' ? 'showing.no_show' : 'showing.complete', showingScopeOf(facts));

  await rpcAsActor(actor, 'complete_broker_showing', {
    p_showing_id: { value: showingId, cast: 'uuid' },
    p_outcome: { value: outcome, cast: 'text' },
    p_note: { value: note?.trim() || null, cast: 'text' },
  });
  return { outcome };
}

/** `completeShowing` with the no-show outcome; the reason is mandatory (`reason_required`). */
export function markNoShow(showingId: string, note: string, actor: Actor, db: Db = prisma): Promise<CompleteShowingResult> {
  return completeShowing(showingId, 'tenant_did_not_attend', note, actor, db);
}

// ---------------------------------------------------------------------------
// Bypass
// ---------------------------------------------------------------------------

/** Rate used when no commission rule covers the listing (what the old setting defaulted to). */
const FALLBACK_BYPASS_COMMISSION_RATE = '0.20';

/**
 * The total commission fraction in force today for the showing's listing: the city's own
 * `commission_rules` row, else the platform default (city_id null), exactly the lookup
 * `close_broker_deal_v2` makes. Falls back to 20 % when no rule covers it.
 */
async function bypassCommissionContext(tx: Db, showingId: string): Promise<{ rate: Prisma.Decimal; cityId: string }> {
  const s = await tx.showingRequest.findUniqueOrThrow({
    where: { id: showingId },
    select: { listing: { select: { purpose: true, listing_source: true, sub_city: { select: { city_id: true } } } } },
  });
  const now = new Date();
  const rules = await tx.commissionRule.findMany({
    where: {
      contract_type: s.listing.purpose === 'rent' ? 'rental' : 'sale',
      listing_source: s.listing.listing_source,
      OR: [{ city_id: s.listing.sub_city.city_id }, { city_id: null }],
      effective_from: { lte: now },
      AND: [{ OR: [{ effective_to: null }, { effective_to: { gt: now } }] }],
    },
    orderBy: { effective_from: 'desc' },
    select: { city_id: true, total_commission_pct: true },
  });
  const rule = rules.find((r) => r.city_id !== null) ?? rules[0];
  return {
    cityId: s.listing.sub_city.city_id,
    rate: rule ? new Prisma.Decimal(rule.total_commission_pct.toString()) : new Prisma.Decimal(FALLBACK_BYPASS_COMMISSION_RATE),
  };
}

/**
 * Flag that the customer and owner dealt directly (`showing.flag_bypass`).
 *
 * The showing is cancelled with reason `bypassed` through the shared SQL path
 * when it can still be (before it has ended); a showing that already completed
 * is only flagged. When the listing's price meets the anti-leakage threshold the
 * dispute and its ledger hold are created, exactly as before.
 */
export async function flagBypass(showingId: string, note: string, actor: Actor, db?: Db): Promise<{ showingId: string }> {
  const cleanNote = note?.trim();
  if (!cleanNote) throw new DomainError('reason_required');

  const sysConfig = await getCurrentSystemConfig();
  const threshold = new Prisma.Decimal((sysConfig?.anti_leakage_threshold_etb ?? 0).toString());

  return inTx(db, async (tx) => {
    const facts = await showingFacts(tx, showingId);
    assertCan(actor, 'showing.flag_bypass', showingScopeOf(facts));

    const row = await tx.showingRequest.findUniqueOrThrow({
      where: { id: showingId },
      select: { customer: { select: { profile_id: true } }, listing_transaction_id: true, listing: { select: { price: true } } },
    });

    if (facts.status && ['requested', 'confirmed', 'in_progress'].includes(facts.status)) {
      await tx.$executeRaw`
        SELECT public._cancel_showing(${showingId}::uuid, 'bypassed'::"ShowingCancelReason", ${actor.id}::uuid, ${cleanNote}::text)`;
    }
    await tx.showingRequest.update({
      where: { id: showingId },
      data: { is_suspicious_bypass: true, bypass_note: cleanNote },
    });
    await tx.auditLog.create({
      data: {
        action: 'bypass_flagged',
        entity_type: 'showing_request',
        entity_id: showingId,
        actor_id: actor.id,
        note: `Bypass flagged: ${cleanNote}`,
      },
    });

    const price = new Prisma.Decimal(row.listing.price.toString());
    if (price.greaterThanOrEqualTo(threshold)) {
      // The hold is the commission the platform would have earned: the rule in force for this
      // listing (the same one a close would freeze). F4: this used to read a loose
      // `company_commission_percentage` setting that nothing else honoured.
      const { rate, cityId } = await bypassCommissionContext(tx, showingId);
      const frozenAmount = price.times(rate);
      const dispute = await tx.dispute.create({
        data: {
          showing_request_id: showingId,
          subject_type: 'showing',
          subject_id: showingId,
          city_id: cityId,
          raised_by_id: actor.id,
          frozen_amount: frozenAmount,
          reason: `Automatic dispute created due to bypass flag. Note: ${cleanNote}`,
          status: 'pending',
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'dispute',
          entity_id: dispute.id,
          actor_id: actor.id,
          note: 'Dispute auto-created from bypass',
        },
      });
      if (row.customer.profile_id) await tx.transactionLedgerEntry.create({
        data: {
          transaction_id: row.listing_transaction_id || undefined,
          recipient_id: row.customer.profile_id,
          amount: frozenAmount,
          entry_type: 'dispute_hold',
          note: `Funds frozen for bypass dispute on showing ${showingId}`,
        },
      });
    }
    return { showingId };
  });
}

// ---------------------------------------------------------------------------
// Reads — oversight, scoped by `can`
// ---------------------------------------------------------------------------

export interface ShowingRow {
  id: string;
  status: ShowingStatus | null;
  outcome: string | null;
  cancelReason: ShowingCancelReason | null;
  scheduledAt: string | null;
  startedAt: string | null;
  codeVerified: boolean;
  suspiciousLocation: boolean;
  listing: { id: string; title: string };
  /** Name only. A phone number is a customer-360 read (`customer.read`), not a showing read. */
  customer: { id: string; name: string } | null;
  requirementId: string | null;
  executor: { id: string; name: string } | null;
  executedBy: { id: string; name: string } | null;
  advisor: { id: string; name: string } | null;
}

export interface ShowingFilters {
  status?: ShowingStatus;
  requirementId?: string;
  executorId?: string;
  limit?: number;
}

const SHOWING_ROW_SELECT = {
  ...SHOWING_FACT_SELECT,
  outcome: true,
  cancel_reason: true,
  started_at: true,
  is_suspicious_location: true,
  executed_by_id: true,
  customer: { select: { id: true, full_name: true, profile_id: true } },
  listing: {
    select: { id: true, title: true, sub_city_id: true, local_broker_id: true, owner_id: true, sub_city: { select: { city_id: true } } },
  },
  requirement: { select: { status: true, current_advisor_id: true, current_advisor: { select: { id: true, full_name: true } } } },
  executor: { select: { id: true, full_name: true } },
  executed_by: { select: { id: true, full_name: true } },
} satisfies Prisma.ShowingRequestSelect;

type ShowingRowRecord = Prisma.ShowingRequestGetPayload<{ select: typeof SHOWING_ROW_SELECT }>;

function toFacts(row: ShowingRowRecord): ShowingFacts {
  return {
    id: row.id,
    status: row.status,
    listingId: row.listing_id,
    listingTitle: row.listing.title,
    cityId: row.listing.sub_city.city_id,
    subCityId: row.listing.sub_city_id,
    listingResponderId: row.listing.local_broker_id ?? row.listing.owner_id,
    requirementId: row.requirement_id,
    customerId: row.customer_id,
    customerProfileId: row.customer?.profile_id ?? null,
    executorId: row.executor_id,
    currentAdvisorId: row.requirement?.current_advisor_id ?? null,
    requirementStatus: (row.requirement?.status as ShowingRequirementStatus | undefined) ?? null,
    scheduledAt: row.scheduled_at,
    codeVerified: row.code_verified_at !== null,
  };
}

function toShowingRow(row: ShowingRowRecord): ShowingRow {
  return {
    id: row.id,
    status: row.status,
    outcome: row.outcome ?? row.outcome ?? null,
    cancelReason: row.cancel_reason,
    scheduledAt: row.scheduled_at?.toISOString() ?? null,
    startedAt: row.started_at?.toISOString() ?? null,
    codeVerified: row.code_verified_at !== null,
    suspiciousLocation: row.is_suspicious_location,
    listing: { id: row.listing.id, title: row.listing.title },
    customer: row.customer ? { id: row.customer.id, name: row.customer.full_name ?? '' } : null,
    requirementId: row.requirement_id,
    executor: row.executor ? { id: row.executor.id, name: row.executor.full_name } : null,
    executedBy: row.executed_by ? { id: row.executed_by.id, name: row.executed_by.full_name } : null,
    advisor: row.requirement?.current_advisor
      ? { id: row.requirement.current_advisor.id, name: row.requirement.current_advisor.full_name }
      : null,
  };
}

/**
 * The rows a role could possibly see, as a query. Narrowing only — every row is
 * then judged by `can(actor, 'showing.read', …)`, so a mistake here can hide a
 * row but never reveal one.
 */
export function visibilityWhere(actor: Actor): Prisma.ShowingRequestWhereInput {
  switch (actor.role) {
    case 'super_admin':
      return {};
    case 'intake_agent':
    case 'city_admin':
      return { city_id: { in: [...(actor.cityIds ?? [])] } };
    case 'subcity_admin':
      return { OR: [{ sub_city_id: { in: [...(actor.subCityIds ?? [])] } }, { executor_id: actor.id }] };
    case 'advisor':
      return { OR: [{ requirement: { current_advisor_id: actor.id } }, { executor_id: actor.id }] };
    default:
      // A broker (their own showings) or anyone else with an executor cell.
      return { executor_id: actor.id };
  }
}

export async function getShowings(actor: Actor, filters: ShowingFilters = {}, db: Db = prisma): Promise<ShowingRow[]> {
  if (!couldAct(actor, 'showing.read')) {
    throw new DomainError('forbidden', { detail: 'showing.read' });
  }
  const where: Prisma.ShowingRequestWhereInput = {
    AND: [
      visibilityWhere(actor),
      filters.status ? { status: filters.status } : {},
      filters.requirementId ? { requirement_id: filters.requirementId } : {},
      filters.executorId ? { executor_id: filters.executorId } : {},
    ],
  };
  const rows = await db.showingRequest.findMany({
    where,
    select: SHOWING_ROW_SELECT,
    orderBy: [{ scheduled_at: 'desc' }, { created_at: 'desc' }],
    take: Math.min(Math.max(filters.limit ?? 100, 1), 200),
  });
  return rows.filter((r) => can(actor, 'showing.read', showingScopeOf(toFacts(r)))).map(toShowingRow);
}

export async function getShowingDetail(showingId: string, actor: Actor, db: Db = prisma): Promise<ShowingRow> {
  const row = await db.showingRequest.findUnique({ where: { id: showingId }, select: SHOWING_ROW_SELECT });
  if (!row) throw new DomainError('showing_not_found');
  // A showing outside the actor's scope reads as absent, not as forbidden: the
  // old screens did the same so an id cannot be probed.
  if (!can(actor, 'showing.read', showingScopeOf(toFacts(row)))) throw new DomainError('showing_not_found');
  return toShowingRow(row);
}

/**
 * Showings where `executor = actor`, still to be conducted — for advisors and
 * admins alike. Execution is an assignment, so this is the one list that is
 * identical for every role.
 */
export async function getMyShowingsToConduct(actor: Actor, db: Db = prisma): Promise<ShowingRow[]> {
  const rows = await db.showingRequest.findMany({
    where: { executor_id: actor.id, status: { in: ['requested', 'confirmed', 'in_progress'] } },
    select: SHOWING_ROW_SELECT,
    orderBy: [{ scheduled_at: 'asc' }],
    take: 100,
  });
  return rows.map(toShowingRow);
}

// ---------------------------------------------------------------------------
// One showing, as the viewer may act on it (Stage 3.5)
// ---------------------------------------------------------------------------

/** What `get_broker_showing` releases to the assigned executor, and nobody else. */
export interface FieldDetails {
  /** First name only — the surname and phone are released after the OTP handshake. */
  customerFirstName: string;
  /** Null until the code is verified (anti-leakage, unchanged). */
  customerPhone: string | null;
  /** For coordination. Null when the executor *is* the advisor. */
  advisor: { id: string; name: string; phone: string | null } | null;
  requirement: { occupants: number | null; moveInFrom: string | null; moveInTo: string | null } | null;
}

export interface ShowingWorkspace extends ShowingRow {
  /** The viewer is the assigned executor — the one condition that unlocks start/OTP/complete. */
  isExecutor: boolean;
  /** Present only for the executor; everyone else reads the row above. */
  field: FieldDetails | null;
  /** "Customer ready to sign → Fill Agreement", when an accepted offer exists for this showing. */
  agreementEntry: AgreementEntry | null;
  /** The oversight actions, judged against this showing, so the page shows no dead button. */
  can: { assignExecutor: boolean; reschedule: boolean; cancel: boolean; flagBypass: boolean };
  /** The bypass flag is already set. */
  bypassFlagged: boolean;
}

interface BrokerShowingPayload {
  customer_first_name?: string | null;
  tenant_phone?: string | null;
  advisor?: { id: string; name: string; phone: string | null } | null;
  requirement?: { occupants: number | null; move_in_from: string | null; move_in_to: string | null } | null;
}

/**
 * One showing for its page. The row is the oversight read (`showing.read`); the
 * executor additionally gets `get_broker_showing`'s coordination details, called
 * as the actor so the SQL's own `_require_showing_executor` is the gate — a
 * non-executor never reaches it, and this function does not try.
 *
 * `isExecutor` is the matrix's `showing.start` cell judged against the real
 * showing, not a comparison of ids, so `super_admin` (a hard veto there) is never
 * shown the field controls however the ids line up.
 */
export async function getShowingWorkspace(showingId: string, actor: Actor, db: Db = prisma): Promise<ShowingWorkspace> {
  const row = await db.showingRequest.findUnique({
    where: { id: showingId },
    select: { ...SHOWING_ROW_SELECT, bypass_note: true, is_suspicious_bypass: true },
  });
  if (!row) throw new DomainError('showing_not_found');
  const facts = toFacts(row);
  const scope = showingScopeOf(facts);
  if (!can(actor, 'showing.read', scope)) throw new DomainError('showing_not_found');

  const isExecutor = can(actor, 'showing.start', scope);

  let field: FieldDetails | null = null;
  if (isExecutor) {
    try {
      const r = await rpcAsActor<BrokerShowingPayload>(actor, 'get_broker_showing', {
        p_showing_id: { value: showingId, cast: 'uuid' },
      });
      field = {
        customerFirstName: r.customer_first_name ?? '',
        customerPhone: r.tenant_phone ?? null,
        advisor: r.advisor ?? null,
        requirement: r.requirement
          ? { occupants: r.requirement.occupants, moveInFrom: r.requirement.move_in_from, moveInTo: r.requirement.move_in_to }
          : null,
      };
    } catch (e) {
      // `not_executor` here means the matrix and the SQL disagree about who is
      // assigned (a reassignment between the two reads). Show the read-only page.
      if (!(e instanceof DomainError)) throw e;
    }
  }

  const agreementEntry =
    row.status === 'completed' || row.status === 'in_progress' || row.status === 'confirmed'
      ? await findAgreementEntry(db, row.requirement_id, row.listing_id)
      : null;

  return {
    ...toShowingRow(row),
    isExecutor,
    field,
    agreementEntry: isExecutor || can(actor, 'offer.read', scope) ? agreementEntry : null,
    can: {
      assignExecutor: can(actor, 'showing.assign_executor', scope),
      reschedule: can(actor, 'showing.reschedule', scope),
      cancel: can(actor, 'showing.cancel', scope),
      flagBypass: can(actor, 'showing.flag_bypass', scope),
    },
    bypassFlagged: row.is_suspicious_bypass,
  };
}

// ---------------------------------------------------------------------------
// The actor's own calendar (`calendar.manage_own`)
// ---------------------------------------------------------------------------

export const BLOCK_TYPES = ['personal_time', 'company_activity'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

/**
 * Block one of the actor's own slots. Advisors, SubCity Admins and City Admins
 * (and premium brokers, from partner-app) manage their **own** calendar; oversight
 * of someone else's stays a read (`canOversee` in `subcity-field.ts`).
 * `slot_taken` when a live showing already holds the slot.
 */
export async function blockMySlot(
  date: string,
  slotIndex: number,
  type: BlockType,
  actor: Actor,
  db?: Db,
): Promise<{ id: string }> {
  assertCan(actor, 'calendar.manage_own', { calendarOwnerId: actor.id });
  if (!SLOT_INDEXES.includes(slotIndex as SlotIndex)) throw new DomainError('invalid_input', { detail: 'slot index' });
  if (!(BLOCK_TYPES as readonly string[]).includes(type)) throw new DomainError('invalid_input', { detail: 'block type' });

  const { start, end } = slotBounds(date, slotIndex as SlotIndex);

  return inTx(db, async (tx) => {
    const clash = await tx.showingRequest.findFirst({
      where: { executor_id: actor.id, scheduled_at: start, status: { in: ['requested', 'confirmed', 'in_progress'] } },
      select: { id: true },
    });
    if (clash) throw new DomainError('slot_taken');

    await tx.calendarSlot.deleteMany({
      where: { owner_id: actor.id, start_at: start, slot_type: { in: [...BLOCK_TYPES] } },
    });
    const created = await tx.calendarSlot.create({
      data: { owner_id: actor.id, slot_type: type, start_at: start, end_at: end },
    });
    await tx.auditLog.create({
      data: {
        action: 'status_change',
        entity_type: 'calendar_slot',
        entity_id: created.id,
        actor_id: actor.id,
        new_value: { slot_type: type, date, slot_index: slotIndex },
        note: `Slot blocked as ${type}`,
      },
    });
    return { id: created.id };
  });
}

export async function unblockMySlot(slotId: string, actor: Actor, db: Db = prisma): Promise<{ id: string }> {
  assertCan(actor, 'calendar.manage_own', { calendarOwnerId: actor.id });
  const slot = await db.calendarSlot.findFirst({
    where: { id: slotId, owner_id: actor.id, slot_type: { in: [...BLOCK_TYPES] } },
    select: { id: true },
  });
  if (!slot) throw new DomainError('not_found');
  await db.calendarSlot.delete({ where: { id: slot.id } });
  return { id: slot.id };
}

/** Exported for the tests: the states a showing can still be moved or cancelled in. */
export const SHOWING_BEFORE_START_STATUSES = BEFORE_START;
