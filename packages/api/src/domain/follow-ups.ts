/**
 * Follow-ups — the one task table (implementation plan Stage 2, Phase 2.5).
 *
 * ---------------------------------------------------------------------------
 * What this replaces
 * ---------------------------------------------------------------------------
 * `callbacks.ts` + `callback-reason.ts`, re-keyed. A `Callback` could hang off
 * any of four things — a contact attempt, a lead, a find-me brief, or a bare
 * listing — and derived the customer from whichever one it was, through four
 * separate resolver calls. A `FollowUp` (Phase 1.4) hangs off exactly one of
 * two: a **requirement**, or an **inquiry** when no requirement exists yet.
 * `ck_follow_up_one_context` makes that a database fact.
 *
 * | Gone | Here |
 * |---|---|
 * | `callbacks.ts#scheduleCallback` (4 contexts, 4 identity resolutions) | `scheduleFollowUp` (2 contexts, customer read off the context) |
 * | `…#completeCallback` / `rescheduleCallback` / `markCallbackUnreachable` | `completeFollowUp` / `rescheduleFollowUp` / `markFollowUpMissed` |
 * | nothing — a callback could not be cancelled, only "missed" | `cancelFollowUp` |
 * | `…#getCallbackQueue` (five buckets in one read) | `getFollowUpQueue(actor, bucket)` |
 * | `…#logCallbackCallAttempt` (an audit row standing in for a dial) | `logActivity({ type: 'call' })` (`domain/activities.ts`) |
 * | `callback-reason.ts` | the vocabulary below |
 *
 * ---------------------------------------------------------------------------
 * Three things that changed, not just moved
 * ---------------------------------------------------------------------------
 * 1. **The assignee is derived, not chosen.** §2.5: "Default assignee: the
 *    requirement's current advisor; for an inquiry, the scheduling agent." So an
 *    intake agent who promises a call-back on a brief that already has an
 *    advisor files it against *that advisor*, instead of against themselves and
 *    then losing it at handover. `_assign_requirement_advisor` moves open
 *    follow-ups with the advisor (Phase 1.7), which only works because the
 *    assignee is the advisor in the first place.
 * 2. **No audit rows.** `callback_scheduled` / `_completed` / `_missed` /
 *    `_rescheduled` are legacy `AuditAction` values, which Stage 2 enables
 *    `trg_audit_legacy_actions` to reject — and their own schema comment admits
 *    they "are not the only record", because `follow_ups` carries status, notes,
 *    `due_at` and `completed_at` itself. The table is the log.
 * 3. **The category is derived from the work, not from a status column.**
 *    `deriveFollowUpCategory` keyed on `Lead.status`, which encoded the whole
 *    funnel in one column (`showing_scheduled`, `negotiating`). A requirement
 *    does not: its showings and offers do. So the stage is an argument here, and
 *    `getFollowUpQueue` computes it from the live children — see
 *    `FollowUpStage`.
 */

import {
  prisma,
  type FollowUpReason,
  type FollowUpStatus,
  type RequirementStatus,
} from '@Gezalink/database';

import { DomainError } from './errors';
import { assertCan, can, type Action, type Actor } from './permissions';
import { type Db } from './customers';
import { assertCanReachInquiry, canReachInquiry, inquiryFacts } from './inquiries';
import { CLOSED_STATUSES, requirementFacts, requirementScopeOf } from './requirements';

function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx));
}

// ---------------------------------------------------------------------------
// Vocabulary — `callback-reason.ts`, re-keyed onto FollowUpReason
// ---------------------------------------------------------------------------

/**
 * Why a follow-up exists. The `FollowUpReason` enum (Phase 1.1) has exactly the
 * six values `CallbackReason` had, so nothing an operator picks changes.
 *
 * **Still a closed enum, not a config table**, for the reason
 * `callback-reason.ts` and `call-disposition.ts` both set out at length: a
 * configurable list means a migration plus a mobile SQL mirror for the
 * lowest-priority item on the roadmap, and a client/server option list that can
 * drift is worse than a fixed one.
 */
export const FOLLOW_UP_REASONS = [
  'customer_requested',
  'missed_call',
  'needs_time_to_decide',
  'awaiting_document',
  'internal_follow_up',
  'other',
] as const satisfies readonly FollowUpReason[];

export const FOLLOW_UP_REASON_LABELS: Record<FollowUpReason, string> = {
  customer_requested: 'Customer asked to be called back',
  missed_call: 'We tried them just now, no answer',
  needs_time_to_decide: 'They need time to decide',
  awaiting_document: 'Waiting on ID / payment / paperwork',
  internal_follow_up: 'Our own follow-up (check in on a case)',
  other: 'Other',
};

export function isFollowUpReason(v: unknown): v is FollowUpReason {
  // Own keys only: `in` would also accept 'toString' and '__proto__'.
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(FOLLOW_UP_REASON_LABELS, v);
}

export interface FollowUpReasonInput {
  reason: unknown;
  note?: string | null;
}

/**
 * The shared gate for every "schedule a follow-up" form.
 *
 * `other` requires a note. `ck_follow_up_other_note` enforces it in the
 * database too, but a refusal here is a field error rather than a constraint
 * name — and without the rule `other` becomes the path of least resistance (one
 * click, no typing) and the column degrades into the unstructured free-for-all
 * `callback-reason.ts` named.
 */
export function validateFollowUpReason(
  input: FollowUpReasonInput | null | undefined,
): { ok: true; reason: FollowUpReason; note: string | null } | { ok: false; message: string } {
  const reason = input?.reason;
  if (!isFollowUpReason(reason)) {
    return { ok: false, message: 'Choose why you’re scheduling this follow-up.' };
  }
  const note = input?.note?.trim() || null;
  if (reason === 'other' && !note) {
    return { ok: false, message: 'Describe why — “Other” needs a note.' };
  }
  return { ok: true, reason, note };
}

/**
 * How far along the work is, for the display category below.
 *
 * This is the argument that replaces `Lead.status`. A `PropertyRequirement`'s
 * status says whose hands the brief is in (`new`, `qualifying`, `active`,
 * `paused`, terminal), never what stage of the funnel it has reached — that is
 * the state of its showings and offers. `getFollowUpQueue` derives it from
 * those; a caller with no such context passes nothing and gets the plain reason
 * label, which is what `callback-reason.ts` did for its non-lead contexts.
 */
export type FollowUpStage = 'intake' | 'matching' | 'showing' | 'offer' | 'closed';

export type FollowUpContextKind = 'requirement' | 'inquiry';

/**
 * One label for the queue, from (reason, context, stage).
 *
 * §2.11 of the advisor plan rejected eight new reason values because six of the
 * spec's categories were `internal_follow_up` with a different context and
 * stage, not a distinct reason. That conclusion holds; only the third input has
 * changed shape. An inquiry-context follow-up keeps collapsing the spec's
 * "Confirm availability" and "Lister follow-up" into one label, deliberately:
 * they share a predicate exactly, so rendering two would mean guessing which one
 * a row meant.
 */
export function deriveFollowUpCategory(
  reason: FollowUpReason,
  context: FollowUpContextKind,
  stage?: FollowUpStage | null,
): string {
  if (reason !== 'internal_follow_up') return FOLLOW_UP_REASON_LABELS[reason];
  if (context === 'inquiry') return 'Availability / lister follow-up';
  switch (stage) {
    case 'matching':
      return 'Confirm showing';
    case 'showing':
      return 'Showing follow-up';
    case 'offer':
      return 'Offer / negotiation follow-up';
    default:
      return 'Case follow-up';
  }
}

// ---------------------------------------------------------------------------
// Buckets
// ---------------------------------------------------------------------------

export type FollowUpBucket = 'due_now' | 'overdue' | 'today' | 'upcoming';

/** How soon counts as "due now" rather than "later today". `DUE_NOW_MINUTES` from `callbacks.ts`. */
export const DUE_NOW_MINUTES = 30;

/**
 * Which bucket an open follow-up falls in. Pure, so the suite asserts the
 * boundaries instead of sleeping, and so `advisor-queues.ts` can reuse it
 * without a second definition of "due".
 *
 * The order of the tests is the order of urgency: past due first, then imminent,
 * then the rest of today, then later. A terminal follow-up is in no bucket at
 * all — `getFollowUpQueue` only ever reads `scheduled` rows.
 */
export function followUpBucket(dueAt: Date, now: Date = new Date()): FollowUpBucket {
  if (dueAt.getTime() < now.getTime()) return 'overdue';
  if (dueAt.getTime() <= now.getTime() + DUE_NOW_MINUTES * 60_000) return 'due_now';
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  return dueAt.getTime() <= endOfToday.getTime() ? 'today' : 'upcoming';
}

// ---------------------------------------------------------------------------
// Facts and authorization
// ---------------------------------------------------------------------------

export interface FollowUpFacts {
  id: string;
  customerId: string;
  requirementId: string | null;
  inquiryId: string | null;
  assigneeId: string | null;
  status: FollowUpStatus;
  reason: FollowUpReason;
  dueAt: Date;
  notes: string | null;
}

async function followUpFacts(db: Db, id: string): Promise<FollowUpFacts> {
  const row = await db.followUp.findUnique({
    where: { id },
    select: {
      id: true,
      customer_id: true,
      requirement_id: true,
      inquiry_id: true,
      assigned_to_id: true,
      status: true,
      reason: true,
      due_at: true,
      notes: true,
    },
  });
  if (!row) throw new DomainError('follow_up_not_found');
  return {
    id: row.id,
    customerId: row.customer_id,
    requirementId: row.requirement_id,
    inquiryId: row.inquiry_id,
    assigneeId: row.assigned_to_id,
    status: row.status,
    reason: row.reason,
    dueAt: row.due_at,
    notes: row.notes,
  };
}

/**
 * `can()` on a follow-up.
 *
 * Two cells have to be satisfiable at once, which is why this is not a plain
 * `assertCan`. `follow_up.complete`'s only non-`✓` cell is **assignee**, and the
 * assignee is a fact about the follow-up; `follow_up.schedule`'s cells are about
 * the *context* (intake in the city, the advisor who owns the brief). So the
 * scope carries both: `assigneeId` from this row, and the city/sub-city/owner
 * facts from whichever context it hangs off.
 *
 * A follow-up on an **inquiry** has no requirement to read a city from, so it
 * falls through to `canReachInquiry`, exactly as `domain/inquiries.ts` resolves
 * every other inquiry-scoped grant — including that function's placeless-customer
 * fallback, so a promise made on a brand-new caller stays workable by the agent
 * who made it.
 */
async function canFollowUp(db: Db, actor: Actor, action: Action, f: FollowUpFacts): Promise<boolean> {
  // The assignee cell first: it is a fact about this row rather than about the
  // place, so it has to be asked even when the context's own scope denies.
  if (can(actor, action, { assigneeId: f.assigneeId })) return true;
  if (f.requirementId) {
    const req = await requirementFacts(db, f.requirementId);
    return can(actor, action, { ...requirementScopeOf(req), assigneeId: f.assigneeId });
  }
  if (f.inquiryId) {
    return canReachInquiry(db, actor, action, await inquiryFacts(db, f.inquiryId));
  }
  return false;
}

async function assertCanFollowUp(db: Db, actor: Actor, action: Action, f: FollowUpFacts): Promise<void> {
  if (!(await canFollowUp(db, actor, action, f))) assertCan(actor, action, {});
}

/** Only a `scheduled` follow-up can be acted on; `ck_follow_up_terminal` agrees. */
function assertOpen(f: FollowUpFacts): void {
  if (f.status !== 'scheduled') {
    throw new DomainError('follow_up_closed', { detail: `follow-up ${f.id} is ${f.status}` });
  }
}

function appendNote(existing: string | null, addition: string | null): string | null {
  if (!addition) return existing;
  return existing ? `${existing}\n${addition}` : addition;
}

// ---------------------------------------------------------------------------
// schedule
// ---------------------------------------------------------------------------

export interface ScheduleFollowUpInput {
  /** Exactly one of the two. `ck_follow_up_one_context` refuses both or neither. */
  requirementId?: string | null;
  inquiryId?: string | null;
  reason: unknown;
  note?: string | null;
  /** ISO string or anything `new Date()` accepts. */
  dueAt: string | Date;
  /** Override the derived assignee. Needs the same grant as scheduling. */
  assignToId?: string | null;
}

export interface FollowUpRow {
  id: string;
  customerId: string;
  requirementId: string | null;
  inquiryId: string | null;
  reason: FollowUpReason;
  reasonLabel: string;
  category: string;
  status: FollowUpStatus;
  dueAt: Date;
  notes: string | null;
  assignedTo: { id: string; full_name: string | null } | null;
  bucket: FollowUpBucket | null;
  context: { kind: FollowUpContextKind; label: string; href: string };
  createdAt: Date;
  completedAt: Date | null;
}

/**
 * Promise to come back to someone.
 *
 * Authorized as `follow_up.schedule` on the **context**: intake in the row's
 * city, the advisor who owns the brief. A terminal requirement is refused — a
 * promise on a closed brief is a task nobody can discharge, and
 * `_requirement_terminal_cascade` would have cancelled it anyway.
 */
export async function scheduleFollowUp(
  input: ScheduleFollowUpInput,
  actor: Actor,
  db?: Db,
): Promise<FollowUpRow> {
  const contexts = Number(Boolean(input.requirementId)) + Number(Boolean(input.inquiryId));
  if (contexts !== 1) {
    throw new DomainError('invalid_input', { detail: 'exactly one of requirementId / inquiryId' });
  }

  const checked = validateFollowUpReason(input);
  if (!checked.ok) {
    throw new DomainError(isFollowUpReason(input.reason) ? 'note_required' : 'reason_required', {
      detail: checked.message,
    });
  }

  const dueAt = new Date(input.dueAt);
  if (Number.isNaN(dueAt.getTime())) {
    throw new DomainError('invalid_input', { detail: 'due_at is not a date' });
  }

  return inTx(db, async (tx) => {
    let customerId: string;
    let assigneeId: string | null;

    if (input.requirementId) {
      const req = await requirementFacts(tx, input.requirementId);
      assertCan(actor, 'follow_up.schedule', requirementScopeOf(req));
      if (CLOSED_STATUSES.includes(req.status)) {
        throw new DomainError('requirement_closed', { detail: `requirement ${req.id} is ${req.status}` });
      }
      customerId = req.customerId;
      // §2.5's default: the brief's current advisor, so the promise lands with
      // whoever will keep it — and so `_assign_requirement_advisor` moves it on
      // the next reassignment. Falls back to the scheduler on an unassigned brief.
      assigneeId = input.assignToId ?? req.currentAdvisorId ?? actor.id;
    } else {
      const inq = await inquiryFacts(tx, input.inquiryId as string);
      await assertCanReachInquiry(tx, actor, 'follow_up.schedule', inq);
      if (!inq.customerId) {
        throw new DomainError('customer_required', { detail: `inquiry ${inq.id} has no customer` });
      }
      customerId = inq.customerId;
      // An inquiry has no advisor; the agent who took the call owns the promise.
      assigneeId = input.assignToId ?? actor.id;
    }

    const row = await tx.followUp.create({
      data: {
        customer_id: customerId,
        requirement_id: input.requirementId ?? null,
        inquiry_id: input.inquiryId ?? null,
        reason: checked.reason,
        due_at: dueAt,
        notes: checked.note,
        assigned_to_id: assigneeId,
        created_by_id: actor.id,
      },
      select: FOLLOW_UP_SELECT,
    });
    return toFollowUpRow(row, { now: new Date() });
  });
}

// ---------------------------------------------------------------------------
// the four closes / moves
// ---------------------------------------------------------------------------

/**
 * Keep the promise. `completed_at` is stamped in the same write, because
 * `ck_follow_up_terminal` requires `status = 'scheduled' ⇔ completed_at IS NULL`
 * — two statements would leave an illegal row in between.
 */
export async function completeFollowUp(
  id: string,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<FollowUpRow> {
  return closeFollowUp(id, 'completed', note ?? null, actor, { requireNote: false }, db);
}

/**
 * Nobody answered. Terminal, and it needs a note — the old
 * `markCallbackUnreachable` required one for the same reason: "missed" without a
 * word is indistinguishable from an agent clearing their queue.
 */
export async function markFollowUpMissed(
  id: string,
  note: string,
  actor: Actor,
  db?: Db,
): Promise<FollowUpRow> {
  return closeFollowUp(id, 'missed', note, actor, { requireNote: true }, db);
}

/**
 * The promise is off — the customer withdrew it, or the work moved elsewhere.
 * `callbacks.ts` had no such path: a promise that no longer applied could only
 * be recorded as `missed`, which made "we failed to reach them" and "there was
 * nothing to reach them about" the same number in every report.
 */
export async function cancelFollowUp(
  id: string,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<FollowUpRow> {
  return closeFollowUp(id, 'cancelled', note ?? null, actor, { requireNote: false }, db);
}

async function closeFollowUp(
  id: string,
  status: Exclude<FollowUpStatus, 'scheduled'>,
  note: string | null,
  actor: Actor,
  opts: { requireNote: boolean },
  db?: Db,
): Promise<FollowUpRow> {
  const trimmed = note?.trim() || null;
  if (opts.requireNote && !trimmed) {
    throw new DomainError('note_required', { detail: `follow-up ${id} → ${status}` });
  }

  return inTx(db, async (tx) => {
    const facts = await followUpFacts(tx, id);
    await assertCanFollowUp(tx, actor, 'follow_up.complete', facts);
    assertOpen(facts);

    // Guarded on the status we read, so two agents closing the same promise at
    // once produce one winner and one `follow_up_closed` rather than two
    // dispositions on one row.
    const flipped = await tx.followUp.updateMany({
      where: { id, status: 'scheduled' },
      data: { status, completed_at: new Date(), notes: appendNote(facts.notes, trimmed) },
    });
    if (flipped.count === 0) throw new DomainError('follow_up_closed', { detail: `follow-up ${id}` });

    const row = await tx.followUp.findUniqueOrThrow({ where: { id }, select: FOLLOW_UP_SELECT });
    return toFollowUpRow(row, { now: new Date() });
  });
}

/**
 * Move the promise to a new time, keeping it open.
 *
 * **Two cells, either of which grants** (a precision on §2.1, recorded in
 * `runbook.md` §Phase 2.5). The matrix has rows for `follow_up.schedule` and
 * `follow_up.complete` and none for "reschedule", and re-dating a promise is
 * between the two: whoever may make one here may move one, and so may the
 * person holding it. Asking only `schedule` would stop an assignee moving a
 * promise on a brief that has since been reassigned away from their scope —
 * leaving a task nobody can clear; asking only `complete` would stop an intake
 * agent from pushing back a promise they made themselves on behalf of an
 * advisor.
 */
export async function rescheduleFollowUp(
  id: string,
  dueAt: string | Date,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<FollowUpRow> {
  const next = new Date(dueAt);
  if (Number.isNaN(next.getTime())) {
    throw new DomainError('invalid_input', { detail: 'due_at is not a date' });
  }

  return inTx(db, async (tx) => {
    const facts = await followUpFacts(tx, id);
    if (!(await canFollowUp(tx, actor, 'follow_up.schedule', facts))) {
      await assertCanFollowUp(tx, actor, 'follow_up.complete', facts);
    }
    assertOpen(facts);

    const row = await tx.followUp.update({
      where: { id },
      data: { due_at: next, notes: appendNote(facts.notes, note?.trim() || null) },
      select: FOLLOW_UP_SELECT,
    });
    return toFollowUpRow(row, { now: new Date() });
  });
}

/**
 * Hand a follow-up to somebody else by hand.
 *
 * Not in §2.5's list, and deliberately thin: it exists because
 * `_assign_requirement_advisor` only moves follow-ups that are assigned to the
 * **outgoing** advisor (Phase 1.7), so a promise an intake agent kept for
 * themselves on a brief that later gained an advisor would otherwise stay with
 * the agent forever. Authorized as `follow_up.schedule` — handing work out is
 * the same grant as creating it.
 */
export async function reassignFollowUp(
  id: string,
  toProfileId: string,
  actor: Actor,
  db?: Db,
): Promise<FollowUpRow> {
  return inTx(db, async (tx) => {
    const facts = await followUpFacts(tx, id);
    await assertCanFollowUp(tx, actor, 'follow_up.schedule', facts);
    assertOpen(facts);
    const row = await tx.followUp.update({
      where: { id },
      data: { assigned_to_id: toProfileId },
      select: FOLLOW_UP_SELECT,
    });
    return toFollowUpRow(row, { now: new Date() });
  });
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const FOLLOW_UP_SELECT = {
  id: true,
  customer_id: true,
  requirement_id: true,
  inquiry_id: true,
  reason: true,
  status: true,
  due_at: true,
  notes: true,
  created_at: true,
  completed_at: true,
  assigned_to: { select: { id: true, full_name: true } },
  requirement: {
    select: {
      id: true,
      status: true,
      current_advisor_id: true,
      _count: { select: { listings: true } },
    },
  },
  inquiry: { select: { id: true, listing: { select: { title: true } } } },
  customer: { select: { full_name: true } },
} as const;

type RawFollowUp = {
  id: string;
  customer_id: string;
  requirement_id: string | null;
  inquiry_id: string | null;
  reason: FollowUpReason;
  status: FollowUpStatus;
  due_at: Date;
  notes: string | null;
  created_at: Date;
  completed_at: Date | null;
  assigned_to: { id: string; full_name: string | null } | null;
  requirement: { id: string; status: RequirementStatus; current_advisor_id: string | null; _count: { listings: number } } | null;
  inquiry: { id: string; listing: { title: string } | null } | null;
  customer: { full_name: string | null } | null;
};

/**
 * The funnel stage a requirement is at, from the facts the queue read already
 * has plus the live-children counts the caller supplies.
 *
 * Deliberately coarse: it drives one display label, so a wrong guess costs a
 * word, and a second query per row to get it exactly right would not.
 */
export function requirementStage(
  req: { status: RequirementStatus; shortlistCount: number },
  live: { showings: number; offers: number } = { showings: 0, offers: 0 },
): FollowUpStage {
  if (CLOSED_STATUSES.includes(req.status)) return 'closed';
  if (live.offers > 0) return 'offer';
  if (live.showings > 0) return 'showing';
  if (req.shortlistCount > 0) return 'matching';
  return 'intake';
}

function toFollowUpRow(
  r: RawFollowUp,
  opts: { now: Date; stage?: FollowUpStage | null },
): FollowUpRow {
  const kind: FollowUpContextKind = r.requirement_id ? 'requirement' : 'inquiry';
  const stage =
    opts.stage ??
    (r.requirement ? requirementStage({ status: r.requirement.status, shortlistCount: r.requirement._count.listings }) : null);

  return {
    id: r.id,
    customerId: r.customer_id,
    requirementId: r.requirement_id,
    inquiryId: r.inquiry_id,
    reason: r.reason,
    reasonLabel: FOLLOW_UP_REASON_LABELS[r.reason],
    category: deriveFollowUpCategory(r.reason, kind, stage),
    status: r.status,
    dueAt: r.due_at,
    notes: r.notes,
    assignedTo: r.assigned_to,
    bucket: r.status === 'scheduled' ? followUpBucket(r.due_at, opts.now) : null,
    context:
      kind === 'requirement'
        ? {
            kind,
            label: r.customer?.full_name ?? 'Requirement',
            href: `/admin/requirements/${r.requirement_id}`,
          }
        : {
            kind,
            label: r.inquiry?.listing?.title ?? r.customer?.full_name ?? 'Inquiry',
            href: `/admin/intake/inquiries/${r.inquiry_id}`,
          },
    createdAt: r.created_at,
    completedAt: r.completed_at,
  };
}

const QUEUE_CAP = 300;

/**
 * One bucket of the actor's own open follow-ups, soonest first.
 *
 * **Assigned, not pooled** — the `FollowUp` model's own rule, carried over from
 * `Callback`: a follow-up is a promise *one* person made, not city-shared work
 * any agent may pick up, so every non-`super_admin` reader sees their own.
 * That is why this read is scoped by `assigned_to_id` rather than by the
 * `requirement.read` city filter the intake inbox uses; the matrix has no
 * follow-up read row, and pooling them would undo the point of deriving the
 * assignee in `scheduleFollowUp`.
 *
 * The bucket is applied **in the query** where it can be (a date range), so an
 * overdue queue does not fetch today's.
 */
export async function getFollowUpQueue(
  actor: Actor,
  bucket: FollowUpBucket,
  opts: { now?: Date; limit?: number; assigneeId?: string } = {},
  db: Db = prisma,
): Promise<FollowUpRow[]> {
  const now = opts.now ?? new Date();
  const take = Math.min(Math.max(opts.limit ?? QUEUE_CAP, 1), QUEUE_CAP);

  // A super_admin may read another agent's queue; nobody else may. `assertCan`
  // with an empty scope is the fail-closed refusal, so the message is the
  // matrix's own rather than a hand-written one.
  let assignee = actor.id;
  if (opts.assigneeId && opts.assigneeId !== actor.id) {
    if (actor.role !== 'super_admin') assertCan(actor, 'follow_up.complete', {});
    assignee = opts.assigneeId;
  }

  const rows = await db.followUp.findMany({
    where: { assigned_to_id: assignee, status: 'scheduled', due_at: bucketRange(bucket, now) },
    orderBy: { due_at: 'asc' },
    take,
    select: FOLLOW_UP_SELECT,
  });
  return rows.map((r) => toFollowUpRow(r, { now }));
}

/** The `due_at` predicate for a bucket — the SQL half of `followUpBucket`. */
function bucketRange(bucket: FollowUpBucket, now: Date): { lt?: Date; gte?: Date; lte?: Date; gt?: Date } {
  const dueNowBy = new Date(now.getTime() + DUE_NOW_MINUTES * 60_000);
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  switch (bucket) {
    case 'overdue':
      return { lt: now };
    case 'due_now':
      return { gte: now, lte: dueNowBy };
    case 'today':
      return { gt: dueNowBy, lte: endOfToday };
    case 'upcoming':
      return { gt: endOfToday };
  }
}

/** How many open follow-ups the actor has due now or already overdue. */
export async function countFollowUpsDue(
  actor: Actor,
  opts: { now?: Date } = {},
  db: Db = prisma,
): Promise<number> {
  const now = opts.now ?? new Date();
  return db.followUp.count({
    where: {
      assigned_to_id: actor.id,
      status: 'scheduled',
      due_at: { lte: new Date(now.getTime() + DUE_NOW_MINUTES * 60_000) },
    },
  });
}
