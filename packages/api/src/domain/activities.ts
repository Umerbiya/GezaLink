/**
 * Activities — the one record of "what happened" (implementation plan Stage 2,
 * Phase 2.5).
 *
 * ---------------------------------------------------------------------------
 * What this replaces
 * ---------------------------------------------------------------------------
 * `call-center-interactions.ts` answered "everything that happened" by unioning
 * five tables that each happened to carry a different subset of the foreign keys
 * — `ContactAttempt`, `CallCenterOnBehalfAction`, `OfferAdvisorAction`,
 * `Callback`, and `AuditLog` rows standing in for lister-chase attempts. Its own
 * header records why: there was no activity table, so there was nowhere for a
 * dial to go, and `audit_logs.entity_id` is an untyped pointer that cannot be
 * filtered by customer at all.
 *
 * `activities` (Phase 1.4) is that table. One row per contact, with every
 * context as a real column, so the timeline is one indexed read per scope
 * instead of five capped reads merged in application code.
 *
 * | Gone | Here |
 * |---|---|
 * | `call-center-interactions.ts#getCallCenterInteractions` (5-source union) | `getActivityTimeline` |
 * | `offers.ts#recordAdvisorAction('owner_outreach_logged' \| 'note')` | `logActivity({ type: 'owner_outreach' \| 'note', offerId })` |
 * | `offers.ts#recordAdvisorAction('owner_nudged')` | `nudgePropertySide` |
 * | `offers.ts#getOfferAdvisorActions` | `getActivityTimeline({ kind: 'offer' })` |
 * | `availability.ts#logListerCall`'s audit-row-as-record | `logActivity({ type: 'call', listingId })` (see `listing-availability.ts`) |
 *
 * ---------------------------------------------------------------------------
 * Three rules
 * ---------------------------------------------------------------------------
 * 1. **The call vocabulary stays in `call-disposition.ts`.** §2.5: "Call rules
 *    come from `call-disposition.ts#validateCallLog`, which is kept." That
 *    module is already pure (no `'use server'`), is already type-bound to the
 *    `CallDisposition` enum, and is already what the dial bar renders from. A
 *    second copy here is exactly the client/server drift its own header rejects.
 * 2. **No audit row.** `activities` *is* the log. The old `callback_*` /
 *    `availability_verified` audit rows existed because the fact had nowhere
 *    else to live (`call-center-interactions.ts`'s header says so for the
 *    lister chase, and `callback_scheduled`'s schema comment admits the rows
 *    "are not the only record"). Writing both would make "how many owners never
 *    pick up" a question with two answers.
 * 3. **An activity never changes a status.** It is the narrative beside the
 *    workflow, not part of it. `trg_requirement_touch_activity` (Phase 1.6)
 *    bumps `property_requirements.last_activity_at` from the insert, which is
 *    the only state an activity moves — and the database does it, not this file.
 */

import {
  prisma,
  type ActivityDirection,
  type ActivityType,
  type CallDisposition,
} from '@Gezalink/database';

import { isCallDisposition, validateCallLog } from '../call-disposition';
import { DomainError } from './errors';
import { assertCan, can, type Action, type Actor, type ResourceScope } from './permissions';
import { assertCanReachCustomer, customerFacts, type Db } from './customers';
import { assertCanReachInquiry, inquiryFacts } from './inquiries';
import {
  assertCanReadOffer,
  offerFacts,
  offerIsLive,
  offerScopeOf,
  propertySideTurn,
  type OfferFacts,
} from './offers';
import { requirementFacts, requirementScopeOf } from './requirements';

/** `inTx` as every other domain module has it: the caller's transaction, or one of our own. */
function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx));
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * The activity types a human may file.
 *
 * `legacy_event` is deliberately absent: it is the backfill's own marker for
 * history that predates this table (`workflow_diagnosis.md` §8), and a live
 * writer reaching for it would make migrated history indistinguishable from
 * today's work.
 */
export const LOGGABLE_ACTIVITY_TYPES = [
  'call',
  'message',
  'note',
  'owner_outreach',
] as const satisfies readonly ActivityType[];

export type LoggableActivityType = (typeof LOGGABLE_ACTIVITY_TYPES)[number];

export function isLoggableActivityType(v: unknown): v is LoggableActivityType {
  return (LOGGABLE_ACTIVITY_TYPES as readonly string[]).includes(v as string);
}

export const ACTIVITY_TYPE_LABELS: Record<LoggableActivityType, string> = {
  call: 'Call',
  message: 'Message',
  note: 'Note',
  owner_outreach: 'Owner outreach',
};

/**
 * Which types need a direction, and which need a body.
 *
 * A `note` has no direction — nobody rang anybody — and `activities.direction`
 * is nullable precisely so it can say that rather than guess `outbound`. A
 * `call`'s disposition is the fact and `validateCallLog` decides whether it also
 * needs a sentence (only `connected` does, for the reason that module
 * documents); the other three types carry nothing but their text, so an empty
 * one is a row that says nothing.
 */
const NEEDS_DIRECTION: readonly LoggableActivityType[] = ['call', 'message'];
const NEEDS_BODY: readonly LoggableActivityType[] = ['message', 'note', 'owner_outreach'];

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

/**
 * The context an activity hangs off. Exactly as `activities`' columns have it:
 * the customer is mandatory, everything else is optional, and more than one may
 * be set at once (a call about a listing, on a requirement, during an offer).
 */
export interface ActivityContext {
  /** Optional: derived from the requirement or the inquiry when absent. */
  customerId?: string | null;
  requirementId?: string | null;
  inquiryId?: string | null;
  listingId?: string | null;
  offerId?: string | null;
  showingId?: string | null;
}

export interface LogActivityInput extends ActivityContext {
  type: LoggableActivityType;
  direction?: ActivityDirection | null;
  disposition?: CallDisposition | null;
  body?: string | null;
}

export interface ActivityRow {
  id: string;
  type: ActivityType;
  direction: ActivityDirection | null;
  disposition: CallDisposition | null;
  body: string | null;
  actor: { id: string; full_name: string | null } | null;
  customerId: string;
  requirementId: string | null;
  inquiryId: string | null;
  listingId: string | null;
  offerId: string | null;
  showingId: string | null;
  createdAt: Date;
}

/**
 * Which customer an activity belongs to, and which requirement it may name.
 *
 * `activities.requirement_id` is a **composite** FK to
 * `(property_requirements.id, customer_id)`, so a requirement from another
 * customer is refused by the database — but as an opaque constraint error
 * half-way through a transaction. Resolving the customer *from* the requirement
 * (rather than trusting both from the caller) makes that case impossible to
 * reach, and means a caller that knows only the requirement need not look the
 * customer up itself.
 */
async function resolveContext(
  db: Db,
  actor: Actor,
  ctx: ActivityContext,
  action: Action,
): Promise<{ customerId: string; requirementId: string | null }> {
  if (ctx.requirementId) {
    const facts = await requirementFacts(db, ctx.requirementId);
    if (ctx.customerId && ctx.customerId !== facts.customerId) {
      throw new DomainError('requirement_customer_mismatch', {
        detail: `requirement ${facts.id} belongs to customer ${facts.customerId}`,
      });
    }
    assertCan(actor, action, requirementScopeOf(facts));
    return { customerId: facts.customerId, requirementId: facts.id };
  }

  if (ctx.inquiryId) {
    const facts = await inquiryFacts(db, ctx.inquiryId);
    if (!facts.customerId) {
      // A guest dial tap nobody has identified yet. There is no customer row to
      // hang the narrative off, and inventing one here would create exactly the
      // unverified-contact identity D7 forbids.
      throw new DomainError('customer_required', { detail: `inquiry ${facts.id} has no customer` });
    }
    if (ctx.customerId && ctx.customerId !== facts.customerId) {
      throw new DomainError('inquiry_customer_mismatch', {
        detail: `inquiry ${facts.id} belongs to customer ${facts.customerId}`,
      });
    }
    await assertCanReachInquiry(db, actor, action, facts);
    // An inquiry already linked to a requirement files the activity against
    // that requirement too: it is the same conversation, and a timeline that
    // dropped it would show the requirement as untouched.
    return { customerId: facts.customerId, requirementId: facts.requirementId };
  }

  if (ctx.customerId) {
    const facts = await customerFacts(db, ctx.customerId);
    assertCanReachCustomer(actor, action, facts);
    return { customerId: facts.id, requirementId: null };
  }

  throw new DomainError('customer_required', { detail: 'an activity needs a customer, a requirement or an inquiry' });
}

// ---------------------------------------------------------------------------
// logActivity
// ---------------------------------------------------------------------------

/**
 * File one activity.
 *
 * Authorized as `activity.log` — intake in the row's city, the owning advisor on
 * their own requirement (§2.1). Note what the requirement branch means: an
 * advisor loses the ability to log against a requirement the moment it is
 * reassigned, which is §2.1's "Previous owner after reassignment" rule applied
 * to the narrative as well as to the writes.
 *
 * Returns the row, because every caller renders it straight back into the
 * timeline it was filed from.
 */
export async function logActivity(
  input: LogActivityInput,
  actor: Actor,
  db?: Db,
): Promise<ActivityRow> {
  if (!isLoggableActivityType(input.type)) {
    throw new DomainError('invalid_input', { detail: `activity type ${String(input.type)}` });
  }

  const body = input.body?.trim() || null;
  let direction = input.direction ?? null;
  let disposition: CallDisposition | null = null;

  if (input.type === 'call') {
    // The one shared gate, so the dial bar's four options and this validation
    // cannot drift (`call-disposition.ts`).
    const call = validateCallLog({ disposition: input.disposition, note: body });
    if (!call.ok) {
      throw new DomainError(isCallDisposition(input.disposition) ? 'note_required' : 'invalid_input', { detail: call.message });
    }
    disposition = call.disposition;
    // A dial we placed, unless the caller says the customer rang us.
    direction = direction ?? 'outbound';
  } else if (input.disposition) {
    // A disposition on a note or a message would be a call that was never a
    // call — and the dial counts read this column.
    throw new DomainError('invalid_input', { detail: 'only a call carries a disposition' });
  }

  if (NEEDS_DIRECTION.includes(input.type) && !direction) {
    throw new DomainError('invalid_input', { detail: `${input.type} needs a direction` });
  }
  if (NEEDS_BODY.includes(input.type) && !body) {
    throw new DomainError('note_required', { detail: `${input.type} needs a note` });
  }

  return inTx(db, async (tx) => {
    const { customerId, requirementId } = await resolveContext(tx, actor, input, 'activity.log');

    const row = await tx.activity.create({
      data: {
        customer_id: customerId,
        requirement_id: requirementId,
        inquiry_id: input.inquiryId ?? null,
        listing_id: input.listingId ?? null,
        offer_id: input.offerId ?? null,
        showing_id: input.showingId ?? null,
        type: input.type,
        direction,
        disposition,
        body,
        actor_id: actor.id,
      },
      select: ACTIVITY_SELECT,
    });
    return toActivityRow(row);
  });
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

const ACTIVITY_SELECT = {
  id: true,
  type: true,
  direction: true,
  disposition: true,
  body: true,
  customer_id: true,
  requirement_id: true,
  inquiry_id: true,
  listing_id: true,
  offer_id: true,
  showing_id: true,
  created_at: true,
  actor: { select: { id: true, full_name: true } },
} as const;

type RawActivity = {
  id: string;
  type: ActivityType;
  direction: ActivityDirection | null;
  disposition: CallDisposition | null;
  body: string | null;
  customer_id: string;
  requirement_id: string | null;
  inquiry_id: string | null;
  listing_id: string | null;
  offer_id: string | null;
  showing_id: string | null;
  created_at: Date;
  actor: { id: string; full_name: string | null } | null;
};

function toActivityRow(r: RawActivity): ActivityRow {
  return {
    id: r.id,
    type: r.type,
    direction: r.direction,
    disposition: r.disposition,
    body: r.body,
    actor: r.actor,
    customerId: r.customer_id,
    requirementId: r.requirement_id,
    inquiryId: r.inquiry_id,
    listingId: r.listing_id,
    offerId: r.offer_id,
    showingId: r.showing_id,
    createdAt: r.created_at,
  };
}

/**
 * The three scopes §2.5 names: one customer, one requirement, or the actor's own
 * day. `offer` is a fourth, and it is not an extension of the list so much as
 * the thing that makes `getOfferAdvisorActions` removable — the advisor action
 * log was never anything but this timeline filtered to one offer.
 */
export type ActivityTimelineScope =
  | { kind: 'customer'; customerId: string }
  | { kind: 'requirement'; requirementId: string }
  | { kind: 'offer'; offerId: string }
  | { kind: 'self' };

export interface ActivityTimelineFilters {
  types?: LoggableActivityType[];
  from?: Date | null;
  to?: Date | null;
  limit?: number;
}

const TIMELINE_DEFAULT = 100;
const TIMELINE_MAX = 300;

/**
 * Read a timeline, newest first.
 *
 * Authorized as the **read** half of the matrix (`requirement.read` for a
 * requirement or an offer, `customer.read` for a customer) rather than as
 * `activity.log`: a city admin may read a case they may not write to, and asking
 * the write row would hide oversight behind a grant it never needed. `self`
 * needs no resource check at all — it is this actor's own rows.
 *
 * The offer scope resolves through the offer's **requirement**, not through
 * `offers.assigned_advisor_id`. That column is half of
 * `workflow_diagnosis.md` §6.3's "two advisor fields that can disagree"; the
 * requirement's `current_advisor_id` is the one owner field, so a reassignment
 * moves the offer's advisor surface with it and nothing has to be kept in step.
 */
export async function getActivityTimeline(
  scope: ActivityTimelineScope,
  actor: Actor,
  filters: ActivityTimelineFilters = {},
  db: Db = prisma,
): Promise<ActivityRow[]> {
  const take = Math.min(Math.max(filters.limit ?? TIMELINE_DEFAULT, 1), TIMELINE_MAX);
  const when =
    filters.from || filters.to
      ? { created_at: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) } }
      : {};
  const types = filters.types?.length ? { type: { in: filters.types } } : {};

  let where: Record<string, unknown>;
  switch (scope.kind) {
    case 'customer': {
      const facts = await customerFacts(db, scope.customerId);
      assertCanReachCustomer(actor, 'customer.read', facts);
      where = { customer_id: scope.customerId };
      break;
    }
    case 'requirement': {
      const facts = await requirementFacts(db, scope.requirementId);
      assertCan(actor, 'requirement.read', requirementScopeOf(facts));
      where = { requirement_id: scope.requirementId };
      break;
    }
    case 'offer': {
      await assertCanReadOffer(db, actor, scope.offerId);
      where = { offer_id: scope.offerId };
      break;
    }
    case 'self':
      where = { actor_id: actor.id };
      break;
  }

  const rows = await db.activity.findMany({
    where: { ...where, ...types, ...when },
    orderBy: { created_at: 'desc' },
    take,
    select: ACTIVITY_SELECT,
  });
  return rows.map(toActivityRow);
}

// ---------------------------------------------------------------------------
// Offers: the advisor's outreach surface
// ---------------------------------------------------------------------------

// The offer loader, scope and "is it live / whose turn" helpers live in
// `./offers` (Phase 2.7 re-homed them here from this file, as the note that sat
// on them asked); the two operations below only use them.

/**
 * How long between two nudges of the same owner. `NUDGE_COOLDOWN_MS` from
 * `offers.ts`, carried over unchanged: without it a frustrated advisor can fill
 * the owner's inbox by mashing one button, which is how a notification channel
 * stops being read.
 */
export const NUDGE_COOLDOWN_MS = 12 * 60 * 60 * 1000;

export interface NudgeResult {
  offerId: string;
  recipientId: string;
  activity: ActivityRow;
}

/**
 * Nudge the party whose turn it is — an in-app notification to the responder,
 * and one `owner_outreach` activity recording that we did.
 *
 * Replaces `recordAdvisorAction('owner_nudged')`, including its three refusals:
 * a terminal offer (`offer_closed`), somebody else's turn (`not_your_turn`) and
 * the cooldown (`rate_limited`). The codes are bare and snake_case because they
 * are API (Stage 2 architecture rule 4) — `not_your_turn` and `offer_closed` are
 * already in the two Expo apps' copy maps, which is why they are reused rather
 * than named afresh.
 *
 * The notification row is written with Prisma inside the transaction rather than
 * through `notifications.ts#notifyInApp`: that module carries `'use server'` and
 * imports `next/cache`, so a domain module importing it could not be loaded by
 * vitest or by `apps/api`. The SQL core does the same thing for the same reason
 * (`_assign_requirement_advisor` inserts its own `in_app_notifications` row).
 */
export async function nudgePropertySide(
  offerId: string,
  actor: Actor,
  opts: { note?: string | null; now?: Date } = {},
  db?: Db,
): Promise<NudgeResult> {
  const now = opts.now ?? new Date();

  return inTx(db, async (tx) => {
    const facts = await offerFacts(tx, offerId);
    assertCan(actor, 'offer.nudge', offerScopeOf(facts));
    if (!offerIsLive(facts)) throw new DomainError('offer_closed', { detail: `offer ${offerId}` });
    if (!propertySideTurn(facts)) throw new DomainError('not_your_turn', { detail: `offer ${offerId}` });

    const recent = await tx.activity.findFirst({
      where: {
        offer_id: offerId,
        type: 'owner_outreach',
        direction: 'outbound',
        created_at: { gt: new Date(now.getTime() - NUDGE_COOLDOWN_MS) },
      },
      select: { id: true },
    });
    if (recent) throw new DomainError('rate_limited', { detail: `offer ${offerId}: nudged within the cooldown` });

    await tx.inAppNotification.create({
      data: {
        recipient_id: facts.listingResponderId,
        template_id: 'offer_owner_nudge',
        payload: { offer_id: facts.id, listing_id: facts.listingId },
        title: 'A customer is waiting on your response',
        body: 'Your GezaLink advisor is following up on a pending offer. Please respond so the buyer isn’t left waiting.',
        deep_link: `/offers/${facts.id}`,
      },
    });

    const row = await tx.activity.create({
      data: {
        customer_id: nudgeCustomerId(facts),
        requirement_id: facts.requirementId,
        listing_id: facts.listingId,
        offer_id: facts.id,
        type: 'owner_outreach',
        direction: 'outbound',
        body: opts.note?.trim() || 'Nudged the property side to respond.',
        actor_id: actor.id,
      },
      select: ACTIVITY_SELECT,
    });

    return { offerId: facts.id, recipientId: facts.listingResponderId, activity: toActivityRow(row) };
  });
}

/**
 * `activities.customer_id` is NOT NULL, and `offers.customer_id` is still
 * nullable during expand (Phase 1.5; NOT NULL in Stage 5.3). An offer with no
 * customer cannot carry a narrative row, and inventing one from `tenant_id`
 * here would be a second identity resolver.
 */
function nudgeCustomerId(f: OfferFacts): string {
  if (f.customerId) return f.customerId;
  throw new DomainError('customer_required', { detail: `offer ${f.id} has no customer yet` });
}
