/**
 * Requirement operations — intake's half of the workflow (implementation plan
 * Stage 2, Phase 2.4).
 *
 *
 *
 * ---------------------------------------------------------------------------
 * Three rules shape every write below
 * ---------------------------------------------------------------------------
 * 1. **Status is never written here.** `_transition_requirement` is the only
 *    sanctioned writer (`trg_requirement_transition_guard`, Phase 1.6), and it
 *    owns the legal-transition table, the preconditions (`advisor_required`,
 *    `purpose_required`, `customer_name_required`, `close_reason_required`), the
 *    terminal cascade and the `requirement_status_changed` audit row. Nothing in
 *    this file sets `status` directly, and a review should reject any patch that
 *    does.
 * 2. **`current_advisor_id` is never written here either.**
 *    `_assign_requirement_advisor` is its only writer: it is optimistic
 *    (`p_expected_current`), moves the open follow-ups with the advisor, files
 *    the `requirement_advisor_events` row and notifies. Passing the value the
 *    caller read is what turns two agents qualifying at once into one
 *    `assignment_conflict` instead of one silent overwrite.
 * 3. **Criteria coercion lives in SQL.** `_normalize_requirement_criteria`
 *    (Phase 2.4's migration) is the one implementation of enum coercion, band
 *    swapping and place resolution, shared by `_create_requirement` and
 *    `_update_requirement_criteria`. Phase 2.3 deviation 3 asked for exactly
 *    this; a TypeScript copy of those rules would be the drift it warns about.
 *
 * ---------------------------------------------------------------------------
 * Why `qualifyRequirement` is two transactions
 * ---------------------------------------------------------------------------
 * §2.4: "No advisor available → raises `no_advisor_available`. The requirement
 * stays `qualifying` and is flagged in the inbox."
 *
 * One transaction cannot do that. A single transaction that raises rolls back
 * its own `new → qualifying` move too, so the requirement goes back to looking
 * untouched and `getIntakeDashboard`'s "no advisor available" count can never be
 * anything but zero — the operator is told nothing, and the work is invisible.
 *
 * So the call is two commits:
 *
 *   1. criteria, `new → qualifying`, `qualified_at` / `qualified_by_id`;
 *   2. advisor resolution, assignment, `→ active`.
 *
 * A failure in (2) leaves exactly the state the document asks for, and it is
 * *distinguishable*: `status = 'qualifying' AND qualified_at IS NOT NULL AND
 * current_advisor_id IS NULL` is "qualified, waiting for an advisor", which is
 * what `awaitingAdvisor` reads and what the inbox flags. "Someone clicked start"
 * has `qualified_at IS NULL` and does not flag.
 *
 * Each half is individually atomic, which is what matters: half of (1) or half
 * of (2) is never visible. A caller that passes its own `db` gets both halves in
 * that one transaction instead — composition wins, and the caller has said it
 * wants all-or-nothing.
 */

import {
  Prisma,
  prisma,
  type AdvisorChangeReason,
  type ListingPurpose,
  type RequirementCloseReason,
  type RequirementListingStatus,
  type RequirementStatus,
} from '@Gezalink/database';

import { DomainError } from './errors';
import { assertCan, can, type Action, type Actor, type ResourceScope } from './permissions';
import {
  assertCanReachCustomer,
  customerFacts,
  maskContactValue,
  type Db,
} from './customers';

/**
 * `inTx` as `customers.ts` has it: use the caller's transaction when given, open
 * one otherwise. The `_*` core functions take **transaction-scoped** advisory
 * locks and row locks, so the transaction is what makes their serialization mean
 * anything.
 */
function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx));
}


/**
 * Reasons an operator may choose when cancelling a requirement by hand.
 *
 *
 */
export const OPERATOR_CLOSE_REASONS = [
  'found_elsewhere',
  'budget_mismatch',
  'no_longer_looking',
  'could_not_contact',
  'customer_cancelled',
  'other',
] as const satisfies readonly RequirementCloseReason[];

export type OperatorCloseReason = (typeof OPERATOR_CLOSE_REASONS)[number];

/** Reasons only the pipeline writes. Listed so a reader can render them. */
export const SYSTEM_CLOSE_REASONS = ['merged'] as const satisfies readonly RequirementCloseReason[];

export const CLOSE_REASON_LABELS: Record<RequirementCloseReason, string> = {
  found_elsewhere: 'Found somewhere else',
  budget_mismatch: 'Budget does not match the market',
  no_longer_looking: 'No longer looking',
  could_not_contact: 'Could not contact',
  customer_cancelled: 'Customer cancelled',
  merged: 'Merged into another requirement',
  other: 'Other',
};

/** One line of operator-facing help per option, for the close form. */
export const CLOSE_REASON_HINTS: Record<OperatorCloseReason, string> = {
  found_elsewhere: 'They have taken another property, ours or someone else’s.',
  budget_mismatch: 'Nothing in their band exists — the search itself is still live elsewhere.',
  no_longer_looking: 'They have called the search off entirely.',
  could_not_contact: 'Unreachable after repeated attempts — nobody said no, we just never got them.',
  customer_cancelled: 'They explicitly asked us to stop.',
  other: 'None of the above — say what happened in the note.',
};

export function isCloseReason(v: unknown): v is RequirementCloseReason {
  return typeof v === 'string' && v in CLOSE_REASON_LABELS;
}

export function isOperatorCloseReason(v: unknown): v is OperatorCloseReason {
  return (OPERATOR_CLOSE_REASONS as readonly string[]).includes(v as string);
}

export interface RequirementClosureInput {
  reason: RequirementCloseReason;
  note?: string | null;
}

/**
 * Shared validation for every hand-entered close.
 *
 * `other` requires a note — `ck_req_other_needs_note` enforces it in the
 * database too, but a refusal here is a field error on the form rather than a
 * constraint name. Without the rule `other` becomes the path of least resistance
 * (one click, no typing) and the column degrades into the unstructured
 * `archived` it replaced.
 */
export function validateClosure(
  input: RequirementClosureInput | null | undefined,
): { ok: true; reason: OperatorCloseReason; note: string | null } | { ok: false; message: string } {
  const reason = input?.reason;
  if (!isCloseReason(reason)) return { ok: false, message: 'Choose why this requirement is being closed.' };
  if (!isOperatorCloseReason(reason)) {
    return { ok: false, message: 'Record a merge by merging the two requirements — it closes the source itself.' };
  }
  const note = input?.note?.trim() || null;
  if (reason === 'other' && !note) {
    return { ok: false, message: 'Describe what happened — “Other” needs a note.' };
  }
  return { ok: true, reason, note };
}

/** One-line rendering of a recorded closure, for read-only surfaces. */
export function describeClosure(
  reason: RequirementCloseReason | null | undefined,
  note?: string | null,
): string | null {
  if (!reason) return null;
  const trimmed = note?.trim();
  return trimmed ? `${CLOSE_REASON_LABELS[reason]} — ${trimmed}` : CLOSE_REASON_LABELS[reason];
}

// ---------------------------------------------------------------------------
// Criteria
// ---------------------------------------------------------------------------

/**
 * The criteria a requirement can be created from or patched with, as
 * `_create_requirement` / `_update_requirement_criteria` take them.
 * Deliberately the same key names as the SQL argument, so there is no mapping
 * layer to get wrong.
 *
 * **A patch distinguishes absent from null.** A key left out is untouched; a key
 * set to `null` clears the field. That is the whole contract of a patch, and it
 * is why `updateRequirementCriteria` forwards the object as given rather than
 * stripping its nulls.
 */
export interface RequirementCriteriaInput {
  purpose?: ListingPurpose | null;
  property_types?: string[] | null;
  sub_city_id?: string | null;
  budget_min?: number | string | null;
  budget_max?: number | string | null;
  bedrooms_min?: number | null;
  bathrooms_min?: number | null;
  area_min?: number | null;
  area_max?: number | null;
  move_in_from?: string | null;
  move_in_to?: string | null;
  occupant_count?: number | null;
  notes?: string | null;
}

/** The criteria keys, in the order a diff reads best. Used by the audit diff. */
export const CRITERIA_KEYS = [
  'purpose',
  'property_types',
  'sub_city_id',
  'budget_min',
  'budget_max',
  'bedrooms_min',
  'bathrooms_min',
  'area_min',
  'area_max',
  'move_in_from',
  'move_in_to',
  'occupant_count',
  'notes',
] as const satisfies readonly (keyof RequirementCriteriaInput)[];

/**
 * `_create_requirement`, with **no authorization of its own**.
 *
 * The bare wrapper, for the callers that have already decided (`createRequirement`
 * below, and `domain/inquiries.ts`, which authorizes on the inquiry's listing and
 * then on the requirement the SQL actually produced). Everything about which city
 * a listing-less brief lands in is the SQL's decision — see Phase 2.3
 * deviation 4 — so the grant can only be checked against the row that came back.
 */
export async function createRequirementRow(
  tx: Db,
  customerId: string,
  criteria: RequirementCriteriaInput,
  actor: Pick<Actor, 'id'>,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ id: string | null }>>`
    SELECT public._create_requirement(
      ${customerId}::uuid,
      ${JSON.stringify(criteria)}::jsonb,
      ${actor.id}::uuid
    ) AS id`;
  const id = rows[0]?.id ?? null;
  if (!id) throw new DomainError('requirement_not_created');
  return id;
}

// ---------------------------------------------------------------------------
// Facts and scope
// ---------------------------------------------------------------------------

/** The facts `can()` needs about a requirement, loaded once per operation. */
export interface RequirementFacts {
  id: string;
  customerId: string;
  status: RequirementStatus;
  cityId: string;
  subCityId: string | null;
  currentAdvisorId: string | null;
  purpose: ListingPurpose | null;
  qualifiedAt: Date | null;
  mergedIntoId: string | null;
  customerProfileId: string | null;
}

const REQUIREMENT_FACT_SELECT = {
  id: true,
  customer_id: true,
  status: true,
  city_id: true,
  primary_sub_city_id: true,
  current_advisor_id: true,
  purpose: true,
  qualified_at: true,
  merged_into_id: true,
  customer: { select: { profile_id: true } },
} as const;

/** Terminal: the record is history and nothing may be written to it. */
export const CLOSED_STATUSES: readonly RequirementStatus[] = ['fulfilled', 'cancelled', 'expired'];
/** The statuses a requirement is "live" in — intake's two plus the advisor's two. */
export const OPEN_STATUSES: readonly RequirementStatus[] = ['new', 'qualifying', 'active', 'paused'];
/** The two statuses intake owns (the matrix's `scope while new/qualifying`). */
export const INTAKE_STATUSES: readonly RequirementStatus[] = ['new', 'qualifying'];

/** Load a requirement's authorization facts, or raise `requirement_not_found`. */
export async function requirementFacts(db: Db, requirementId: string): Promise<RequirementFacts> {
  const row = await db.propertyRequirement.findUnique({
    where: { id: requirementId },
    select: REQUIREMENT_FACT_SELECT,
  });
  if (!row) throw new DomainError('requirement_not_found');
  return {
    id: row.id,
    customerId: row.customer_id,
    status: row.status,
    cityId: row.city_id,
    subCityId: row.primary_sub_city_id,
    currentAdvisorId: row.current_advisor_id,
    purpose: row.purpose,
    qualifiedAt: row.qualified_at,
    mergedIntoId: row.merged_into_id,
    customerProfileId: row.customer.profile_id,
  };
}

/**
 * The `ResourceScope` a requirement is judged by.
 *
 * `requirementStatus` is the field that makes a **status-qualified** cell
 * decidable at all. `shortlist.write`, `requirement.update_criteria` and
 * `requirement.merge` are all "scope while `new`/`qualifying`" for intake and
 * "owner while `active`/`paused`" for the advisor, and a scope without a status
 * makes `can()` fail-closed — it denies the entire role the cell was written
 * for. Phase 2.3 hit this twice (`runbook.md` §Phase 2.3, "two authorization
 * gaps"); this is the shape that fixes it, and it is exported so there is one
 * of it.
 */
export function requirementScopeOf(f: RequirementFacts): ResourceScope {
  return {
    cityId: f.cityId,
    subCityId: f.subCityId,
    currentAdvisorId: f.currentAdvisorId,
    requirementStatus: f.status,
    customerProfileId: f.customerProfileId,
  };
}

/** `requirementScopeOf`, loading the facts first. */
export async function requirementScope(db: Db, requirementId: string): Promise<ResourceScope> {
  return requirementScopeOf(await requirementFacts(db, requirementId));
}

/** `can()` on a requirement, or `FORBIDDEN`. */
export function assertCanRequirement(actor: Actor, action: Action, f: RequirementFacts): void {
  assertCan(actor, action, requirementScopeOf(f));
}

/** A closed requirement is read-only; `super_admin`'s `✓` does not reopen it. */
function assertOpen(f: RequirementFacts): void {
  if (CLOSED_STATUSES.includes(f.status)) {
    throw new DomainError('requirement_closed', { detail: `requirement ${f.id} is ${f.status}` });
  }
}

/**
 * "Qualified, and waiting for an advisor" — the state a failed
 * `qualifyRequirement` leaves behind, and the only thing that tells it apart
 * from "someone clicked start". See the file header.
 */
export function isAwaitingAdvisor(f: Pick<RequirementFacts, 'status' | 'qualifiedAt' | 'currentAdvisorId'>): boolean {
  return f.status === 'qualifying' && f.qualifiedAt !== null && f.currentAdvisorId === null;
}

// ---------------------------------------------------------------------------
// SQL core wrappers
// ---------------------------------------------------------------------------

async function transitionRequirement(
  tx: Db,
  requirementId: string,
  to: RequirementStatus,
  actorId: string,
  opts: { reason?: RequirementCloseReason | null; note?: string | null } = {},
): Promise<void> {
  await tx.$executeRaw`
    SELECT public._transition_requirement(
      ${requirementId}::uuid,
      ${to}::public."RequirementStatus",
      ${actorId}::uuid,
      ${opts.reason ?? null}::public."RequirementCloseReason",
      ${opts.note ?? null}::text)`;
}

async function assignAdvisor(
  tx: Db,
  requirementId: string,
  advisorId: string,
  reason: AdvisorChangeReason,
  actorId: string,
  opts: { note?: string | null; expectedCurrent?: string | null } = {},
): Promise<void> {
  await tx.$executeRaw`
    SELECT public._assign_requirement_advisor(
      ${requirementId}::uuid,
      ${advisorId}::uuid,
      ${reason}::public."AdvisorChangeReason",
      ${actorId}::uuid,
      ${opts.note ?? null}::text,
      ${opts.expectedCurrent ?? null}::uuid)`;
}

/** `resolve_requirement_advisor` — tiered pick, or null when no advisor is active at all. */
async function resolveAdvisor(tx: Db, requirementId: string): Promise<string | null> {
  const rows = await tx.$queryRaw<Array<{ id: string | null }>>`
    SELECT public.resolve_requirement_advisor(${requirementId}::uuid) AS id`;
  return rows[0]?.id ?? null;
}

async function applyCriteria(
  tx: Db,
  requirementId: string,
  patch: RequirementCriteriaInput,
  actorId: string,
): Promise<void> {
  await tx.$executeRaw`
    SELECT public._update_requirement_criteria(
      ${requirementId}::uuid,
      ${JSON.stringify(patch)}::jsonb,
      ${actorId}::uuid)`;
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

/** The criteria columns, as the audit diff reads them. */
type CriteriaSnapshot = Record<string, unknown>;

async function criteriaSnapshot(db: Db, requirementId: string): Promise<CriteriaSnapshot> {
  const row = await db.propertyRequirement.findUniqueOrThrow({
    where: { id: requirementId },
    select: {
      purpose: true,
      property_types: true,
      primary_sub_city_id: true,
      city_id: true,
      budget_min: true,
      budget_max: true,
      bedrooms_min: true,
      bathrooms_min: true,
      area_min: true,
      area_max: true,
      move_in_from: true,
      move_in_to: true,
      occupant_count: true,
      notes: true,
    },
  });
  // Decimal and Date are not JSON values; the audit row has to hold strings.
  return {
    purpose: row.purpose,
    property_types: row.property_types,
    sub_city_id: row.primary_sub_city_id,
    city_id: row.city_id,
    budget_min: row.budget_min?.toString() ?? null,
    budget_max: row.budget_max?.toString() ?? null,
    bedrooms_min: row.bedrooms_min,
    bathrooms_min: row.bathrooms_min,
    area_min: row.area_min,
    area_max: row.area_max,
    move_in_from: row.move_in_from?.toISOString().slice(0, 10) ?? null,
    move_in_to: row.move_in_to?.toISOString().slice(0, 10) ?? null,
    occupant_count: row.occupant_count,
    notes: row.notes,
  };
}

/** Only what changed, both sides. An empty diff means the write was a no-op. */
function diffSnapshots(before: CriteriaSnapshot, after: CriteriaSnapshot): {
  old: CriteriaSnapshot;
  new: CriteriaSnapshot;
  changed: string[];
} {
  const oldValue: CriteriaSnapshot = {};
  const newValue: CriteriaSnapshot = {};
  const changed: string[] = [];
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue;
    oldValue[key] = before[key] ?? null;
    newValue[key] = after[key] ?? null;
    changed.push(key);
  }
  return { old: oldValue, new: newValue, changed };
}

async function writeRequirementAudit(
  db: Db,
  input: {
    requirementId: string;
    actorId: string;
    oldValue?: Record<string, unknown>;
    newValue?: Record<string, unknown>;
    note?: string | null;
  },
): Promise<void> {
  await db.auditLog.create({
    data: {
      action: 'requirement_updated',
      entity_type: 'property_requirement',
      entity_id: input.requirementId,
      actor_id: input.actorId,
      ...(input.oldValue ? { old_value: input.oldValue as Prisma.InputJsonValue } : {}),
      ...(input.newValue ? { new_value: input.newValue as Prisma.InputJsonValue } : {}),
      note: input.note ?? null,
    },
  });
}

// ---------------------------------------------------------------------------
// create
// ---------------------------------------------------------------------------

export interface CreateRequirementResult {
  requirementId: string;
  customerId: string;
  /** True when the actor is an advisor and the requirement became theirs. */
  assignedToActor: boolean;
}

/**
 * File a new brief for an existing customer.
 *
 * Lands in `new`, whoever creates it: §2.4's "an advisor creating one →
 * assigned to them, **still `new` until qualified**". Ownership and
 * qualification are two different facts, and conflating them is how the old
 * model ended up with advisors owning cases nobody had ever spoken to.
 *
 * Authorized twice, for the reason `logInboundInquiry` is: the customer's grant
 * before the write (`requirement.create`'s advisor cell is "own customer"), and
 * the requirement's own grant after it, because the city a listing-less brief
 * lands in follows `_create_requirement`'s rule and resolving it here would be a
 * second implementation of that rule. A refusal raises and the transaction rolls
 * the requirement back.
 */
export async function createRequirement(
  customerId: string,
  criteria: RequirementCriteriaInput,
  actor: Actor,
  db?: Db,
): Promise<CreateRequirementResult> {
  return inTx(db, async (tx) => {
    const customer = await customerFacts(tx, customerId);
    assertCanReachCustomer(actor, 'requirement.create', customer);
    if (customer.mergedIntoId) {
      throw new DomainError('customer_merged', {
        detail: `customer ${customerId} was merged into ${customer.mergedIntoId}`,
      });
    }

    const requirementId = await createRequirementRow(tx, customerId, criteria, actor);
    const facts = await requirementFacts(tx, requirementId);
    assertCanRequirement(actor, 'requirement.create', facts);

    // "An advisor creating one -> assigned to them." Through the one writer, so
    // the `requirement_advisor_events` row exists like any other assignment.
    // `_assign_requirement_advisor` skips its own notification when advisor and
    // actor are the same person, which is exactly right here.
    //
    // No separate `requirement.assign` check, and that is the matrix's own
    // reading rather than an omission: §2.1's `requirement.assign` row denies
    // the advisor column outright (`–`), while its `requirement.create` row
    // grants the advisor "own customer; **becomes theirs**". The ownership is
    // part of the create grant — an advisor filing a brief for their own
    // customer, not an advisor handing work to somebody. Asking the assign row
    // here would deny the one case §2.4 names.
    let assignedToActor = false;
    if (actor.role === 'advisor') {
      await assignAdvisor(tx, requirementId, actor.id, 'initial_assignment', actor.id, { expectedCurrent: null });
      assignedToActor = true;
    }

    return { requirementId, customerId, assignedToActor };
  });
}

// ---------------------------------------------------------------------------
// criteria
// ---------------------------------------------------------------------------

export interface UpdateRequirementCriteriaResult {
  requirementId: string;
  /** The criteria keys this call actually changed. Empty means nothing moved. */
  changed: string[];
}

/**
 * Amend a brief.
 *
 * Replaces both halves of the old split: `amendLeadQualification` (the case
 * owner's later edits, which deliberately did **not** touch `qualified_by_id`)
 * and the qualification write that always overwrote it. Here they are one
 * operation with one audit action, and `qualified_at` / `qualified_by_id` move
 * only in `qualifyRequirement` — which is the distinction the old pair of
 * actions was trying to express with two of everything.
 *
 * **Who may call it depends on the status**, which is the whole reason
 * `requirementScopeOf` carries one: intake while `new`/`qualifying`, the owning
 * advisor while `active`/`paused`. A closed requirement is refused outright, for
 * every role including `super_admin` — the matrix's `✓` is about reach, not
 * about reopening history.
 */
export async function updateRequirementCriteria(
  requirementId: string,
  patch: RequirementCriteriaInput,
  actor: Actor,
  opts: { note?: string | null } = {},
  db?: Db,
): Promise<UpdateRequirementCriteriaResult> {
  return inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    assertCanRequirement(actor, 'requirement.update_criteria', facts);
    assertOpen(facts);

    const before = await criteriaSnapshot(tx, requirementId);
    await applyCriteria(tx, requirementId, patch, actor.id);
    const after = await criteriaSnapshot(tx, requirementId);

    const diff = diffSnapshots(before, after);
    // No audit row for a no-op. An `audit_logs` full of empty diffs is how a
    // log stops being read.
    if (diff.changed.length) {
      await writeRequirementAudit(tx, {
        requirementId,
        actorId: actor.id,
        oldValue: diff.old,
        newValue: diff.new,
        note: opts.note?.trim() || null,
      });
    }

    return { requirementId, changed: diff.changed };
  });
}

// ---------------------------------------------------------------------------
// qualification
// ---------------------------------------------------------------------------

/**
 * "I'm on it" — `new → qualifying`, so two agents do not both ring the same
 * person. Optional: `qualifyRequirement` does it for you.
 *
 * The race is decided by `_transition_requirement`'s `SELECT … FOR UPDATE` plus
 * its same-status check: the second caller gets `illegal_transition`, which is
 * §2.4's acceptance criterion.
 */
export async function startQualifying(
  requirementId: string,
  actor: Actor,
  db?: Db,
): Promise<{ id: string }> {
  return inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    assertCanRequirement(actor, 'requirement.qualify', facts);
    assertOpen(facts);
    await transitionRequirement(tx, requirementId, 'qualifying', actor.id);
    return { id: requirementId };
  });
}

export interface QualifyRequirementInput {
  /** Applied before the activation preconditions are checked, so a missing purpose can be supplied here. */
  criteria?: RequirementCriteriaInput | null;
  /** An explicit advisor. Absent ⇒ `resolve_requirement_advisor`'s tiered pick. */
  advisorId?: string | null;
  note?: string | null;
}

export interface QualifyRequirementResult {
  requirementId: string;
  advisorId: string;
  /** Criteria keys the qualification changed, if any. */
  changed: string[];
}

/**
 * Qualify a brief and put it in an advisor's hands: `→ active`.
 *
 * Two commits (file header). The first half is the record that the brief was
 * worked; the second is the handover. A `no_advisor_available` between them is a
 * real, visible state rather than a rollback that hides the work.
 *
 * Preconditions are the SQL's, not re-stated here:
 *   - `customer_name_required` — `_transition_requirement` refuses `active` for a
 *     customer with no `full_name`. §2.4's second acceptance criterion, and it is
 *     checked against the row inside the transaction rather than against whatever
 *     the form happened to send.
 *   - `purpose_required` — same function, same reason.
 *   - `advisor_not_eligible` / `assignment_conflict` —
 *     `_assign_requirement_advisor`. The conflict is §2.4's first acceptance
 *     criterion: `p_expected_current` is the advisor this caller read, so the
 *     second of two concurrent qualifications is refused rather than silently
 *     overwriting the first.
 */
export async function qualifyRequirement(
  requirementId: string,
  input: QualifyRequirementInput,
  actor: Actor,
  db?: Db,
): Promise<QualifyRequirementResult> {
  // Phase one: criteria, `qualifying`, and the qualification stamp.
  const changed = await inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    assertCanRequirement(actor, 'requirement.qualify', facts);
    assertOpen(facts);
    if (input.advisorId) assertCanRequirement(actor, 'requirement.assign', facts);

    let changedKeys: string[] = [];
    if (input.criteria) {
      const before = await criteriaSnapshot(tx, requirementId);
      await applyCriteria(tx, requirementId, input.criteria, actor.id);
      const after = await criteriaSnapshot(tx, requirementId);
      const diff = diffSnapshots(before, after);
      changedKeys = diff.changed;
      if (diff.changed.length) {
        await writeRequirementAudit(tx, {
          requirementId,
          actorId: actor.id,
          oldValue: diff.old,
          newValue: diff.new,
          note: input.note?.trim() || null,
        });
      }
    }

    if (facts.status === 'new') await transitionRequirement(tx, requirementId, 'qualifying', actor.id);

    // Not a status column, so it is written directly — `qualified_at` has no
    // sanctioned writer of its own and no guard trigger.
    await tx.propertyRequirement.update({
      where: { id: requirementId },
      data: { qualified_at: new Date(), qualified_by_id: actor.id },
    });

    return changedKeys;
  });

  // Phase two: the advisor, then activation.
  const advisorId = await inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    // Re-asked on the facts as they are NOW: the first commit moved the status,
    // and between the two commits another agent may have taken the requirement.
    assertCanRequirement(actor, 'requirement.qualify', facts);
    assertOpen(facts);

    const chosen = input.advisorId ?? (await resolveAdvisor(tx, requirementId));
    if (!chosen) {
      throw new DomainError('no_advisor_available', {
        detail: `requirement ${requirementId}: no active advisor to assign`,
      });
    }

    // Already theirs (a retry after `no_advisor_available`, or a re-qualify):
    // `_assign_requirement_advisor` returns without a history row in that case,
    // so this is safe to repeat.
    await assignAdvisor(tx, requirementId, chosen, 'initial_assignment', actor.id, {
      note: input.note ?? null,
      expectedCurrent: facts.currentAdvisorId,
    });

    await transitionRequirement(tx, requirementId, 'active', actor.id);
    return chosen;
  });

  return { requirementId, advisorId, changed };
}

// ---------------------------------------------------------------------------
// cancel
// ---------------------------------------------------------------------------

/**
 * Close a brief with a reason. The cascade — open offers withdrawn, unstarted
 * showings cancelled, scheduled follow-ups cancelled, the listing reopened where
 * a reservation lapses — is `_requirement_terminal_cascade`, which
 * `_transition_requirement` runs inside the same transaction (Phase 2.9
 * documents it; Phase 1.7 shipped it).
 *
 * It can refuse: `showing_in_progress` (someone is standing in the property
 * right now) and `requirement_has_signed_agreement` (there is a signed paper
 * trail) are the two states a cancellation must not walk over.
 */
export async function cancelRequirement(
  requirementId: string,
  reason: RequirementCloseReason,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<{ id: string }> {
  const check = validateClosure({ reason, note });
  if (!check.ok) {
    throw new DomainError(isCloseReason(reason) ? 'invalid_input' : 'reason_required', { detail: check.message });
  }

  return inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    const scope = requirementScopeOf(facts);
    assertCan(actor, 'requirement.cancel', scope);
    // §2.1's customer cell is "own, close reason `customer_cancelled`". The
    // restriction applies only when that cell is the ONLY thing granting — a
    // city admin who happens to be the customer still closes for any reason —
    // so it is decided by re-asking the matrix with the self cell removed,
    // rather than by guessing from the role. Same posture as `showing.cancel`'s
    // executor restriction ("enforced in domain/showings.ts").
    if (check.reason !== 'customer_cancelled' && !can(actor, 'requirement.cancel', { ...scope, customerProfileId: null })) {
      throw new DomainError('invalid_close_reason', {
        detail: 'A customer closing their own requirement records it as customer_cancelled.',
      });
    }
    assertOpen(facts);
    await transitionRequirement(tx, requirementId, 'cancelled', actor.id, {
      reason: check.reason,
      note: check.note,
    });
    return { id: requirementId };
  });
}

// ---------------------------------------------------------------------------
// pause / resume
// ---------------------------------------------------------------------------

/**
 * "The customer asked us to wait" — `active → paused`. The owning advisor's call
 * (`requirement.pause`); intake and the oversight roles have no cell for it.
 * A paused brief still owns its advisor, shortlist and live work; it only drops
 * out of the "needs action" buckets.
 */
export async function pauseRequirement(requirementId: string, actor: Actor, db?: Db): Promise<{ id: string }> {
  return inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    assertCanRequirement(actor, 'requirement.pause', facts);
    if (facts.status !== 'active') {
      throw new DomainError('illegal_transition', { detail: `requirement ${facts.id}: ${facts.status} -> paused` });
    }
    await transitionRequirement(tx, requirementId, 'paused', actor.id);
    return { id: requirementId };
  });
}

/** `paused → active`. The SQL core re-checks the activation preconditions. */
export async function resumeRequirement(requirementId: string, actor: Actor, db?: Db): Promise<{ id: string }> {
  return inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    assertCanRequirement(actor, 'requirement.resume', facts);
    if (facts.status !== 'paused') {
      throw new DomainError('illegal_transition', { detail: `requirement ${facts.id}: ${facts.status} -> active` });
    }
    await transitionRequirement(tx, requirementId, 'active', actor.id);
    return { id: requirementId };
  });
}

// ---------------------------------------------------------------------------
// merge
// ---------------------------------------------------------------------------

/**
 * How two shortlist rows for the same listing are reconciled when one
 * requirement absorbs another.
 *
 * "Keep the most advanced status" (§2.4) in funnel order, with the two terminal
 * values ranked deliberately: a `rejected` row is the **customer's own
 * decision** and cannot be recovered from anywhere else, while `unavailable` is
 * a fact about the listing that the listing itself still carries. So a rejection
 * outranks an unavailability, and neither is ever downgraded to `interested` —
 * the same "only ever a promotion" rule `linkInquiry`'s upsert applies.
 */
const SHORTLIST_RANK: Record<RequirementListingStatus, number> = {
  suggested: 0,
  interested: 1,
  unavailable: 2,
  rejected: 3,
};

export interface MergeRequirementsResult {
  sourceId: string;
  targetId: string;
  moved: {
    inquiries: number;
    shortlist: number;
    duplicateShortlist: number;
    showings: number;
    offers: number;
    activities: number;
    followUps: number;
  };
}

/**
 * Merge `sourceId` into `targetId`: one customer, one brief.
 *
 * The duplicate briefs this cleans up are real and routine — a find-me always
 * creates a new requirement (Phase 2.3: "a find-me is an explicit new brief, not
 * an attach"), so a customer who files one and then rings about a listing has
 * two. Nothing in the old model could join them.
 *
 * **Order is load-bearing**, for the same reason `mergeCustomers`' is: the
 * children move while the source is still live, and only then is the source
 * cancelled. Doing it the other way round would run
 * `_requirement_terminal_cascade` over offers and showings that are about to
 * belong to the target — withdrawing live offers and cancelling booked showings
 * that should simply have moved.
 *
 *  1. Inquiries, activities and follow-ups — a plain re-point; the composite
 *     `(requirement_id, customer_id)` FKs are satisfied because both sides have
 *     the same customer, which is checked first.
 *  2. Shortlist rows. A listing the target already holds is **deleted** rather
 *     than moved (`uq_requirement_listing`), after promoting the surviving row
 *     to the more advanced of the two statuses.
 *  3. Offers and showings.
 *  4. `_transition_requirement(source → cancelled, 'merged')`, whose cascade now
 *     finds nothing left to cancel.
 *  5. `merged_into_id`. Last, because `ck_req_merged` requires the `cancelled`
 *     status and the `merged` reason to already be in place.
 */
export async function mergeRequirements(
  sourceId: string,
  targetId: string,
  actor: Actor,
  opts: { note?: string | null } = {},
  db?: Db,
): Promise<MergeRequirementsResult> {
  if (sourceId === targetId) throw new DomainError('requirement_merge_self');

  return inTx(db, async (tx) => {
    const [source, target] = await Promise.all([
      requirementFacts(tx, sourceId),
      requirementFacts(tx, targetId),
    ]);

    // Same customer only. The composite FKs would refuse the move anyway, but as
    // an opaque constraint error half-way through rather than something the UI
    // can act on.
    if (source.customerId !== target.customerId) throw new DomainError('requirement_customer_mismatch');

    // Both sides: a merge reads one brief's whole history into another, so the
    // grant on one of them is not enough.
    assertCanRequirement(actor, 'requirement.merge', source);
    assertCanRequirement(actor, 'requirement.merge', target);
    assertOpen(source);
    assertOpen(target);

    // (1) the plain re-points
    const [inquiries, activities, followUps] = await Promise.all([
      tx.inquiry.updateMany({ where: { requirement_id: sourceId }, data: { requirement_id: targetId } }),
      tx.activity.updateMany({ where: { requirement_id: sourceId }, data: { requirement_id: targetId } }),
      tx.followUp.updateMany({ where: { requirement_id: sourceId }, data: { requirement_id: targetId } }),
    ]);

    // (2) shortlist, deduped on (requirement, listing)
    const [sourceRows, targetRows] = await Promise.all([
      tx.requirementListing.findMany({
        where: { requirement_id: sourceId },
        select: { id: true, listing_id: true, status: true },
      }),
      tx.requirementListing.findMany({
        where: { requirement_id: targetId },
        select: { id: true, listing_id: true, status: true },
      }),
    ]);
    const held = new Map(targetRows.map((r) => [r.listing_id, r]));
    const duplicates = sourceRows.filter((r) => held.has(r.listing_id));
    for (const dup of duplicates) {
      const keep = held.get(dup.listing_id)!;
      if (SHORTLIST_RANK[dup.status] > SHORTLIST_RANK[keep.status]) {
        await tx.requirementListing.update({ where: { id: keep.id }, data: { status: dup.status } });
      }
    }
    if (duplicates.length) {
      await tx.requirementListing.deleteMany({ where: { id: { in: duplicates.map((d) => d.id) } } });
    }
    const movable = sourceRows.filter((r) => !held.has(r.listing_id));
    if (movable.length) {
      await tx.requirementListing.updateMany({
        where: { id: { in: movable.map((r) => r.id) } },
        data: { requirement_id: targetId },
      });
    }

    // (3) offers and showings
    const [offers, showings] = await Promise.all([
      tx.offer.updateMany({ where: { requirement_id: sourceId }, data: { requirement_id: targetId } }),
      tx.showingRequest.updateMany({ where: { requirement_id: sourceId }, data: { requirement_id: targetId } }),
    ]);

    // (4) close the source, then (5) point it at the target.
    const note = opts.note?.trim() || `merged into requirement ${targetId}`;
    await transitionRequirement(tx, sourceId, 'cancelled', actor.id, { reason: 'merged', note });
    await tx.propertyRequirement.update({ where: { id: sourceId }, data: { merged_into_id: targetId } });

    const moved = {
      inquiries: inquiries.count,
      shortlist: movable.length,
      duplicateShortlist: duplicates.length,
      showings: showings.count,
      offers: offers.count,
      activities: activities.count,
      followUps: followUps.count,
    };

    await writeRequirementAudit(tx, {
      requirementId: targetId,
      actorId: actor.id,
      oldValue: { merged_from: sourceId },
      newValue: { merged_from: sourceId, moved },
      note,
    });

    return { sourceId, targetId, moved };
  });
}

// ---------------------------------------------------------------------------
// move one listing
// ---------------------------------------------------------------------------

export interface MoveListingResult {
  listingId: string;
  sourceRequirementId: string;
  targetRequirementId: string;
  moved: { showings: number; offers: number };
  /** True when the target already had this listing and the source row was folded into it. */
  deduped: boolean;
}

/**
 * Move one shortlisted listing — and the work hanging off it — from one of the
 * customer's requirements to another.
 *
 * The narrow sibling of `mergeRequirements`, for the case where only part of a
 * brief was misfiled: a customer looking to rent *and* to buy whose sale
 * enquiry landed on the rental requirement. `_find_or_create_requirement`'s D5
 * attach rule matches on purpose, so this is the correction for the rows that
 * slipped through it — a two-purpose customer who contacted a sale listing
 * before their sale brief existed.
 *
 * Showings and offers follow the listing, scoped to this customer, because a
 * showing filed under the wrong brief is invisible on the right one.
 */
export async function moveListingToRequirement(
  requirementListingId: string,
  targetRequirementId: string,
  actor: Actor,
  db?: Db,
): Promise<MoveListingResult> {
  return inTx(db, async (tx) => {
    const row = await tx.requirementListing.findUnique({
      where: { id: requirementListingId },
      select: { id: true, listing_id: true, requirement_id: true, status: true },
    });
    if (!row) throw new DomainError('requirement_listing_not_found');
    if (row.requirement_id === targetRequirementId) {
      throw new DomainError('requirement_listing_already_there');
    }

    const [source, target] = await Promise.all([
      requirementFacts(tx, row.requirement_id),
      requirementFacts(tx, targetRequirementId),
    ]);
    if (source.customerId !== target.customerId) throw new DomainError('requirement_customer_mismatch');

    assertCanRequirement(actor, 'requirement.move_listing', source);
    assertCanRequirement(actor, 'requirement.move_listing', target);
    assertOpen(target);

    // The shortlist row itself: fold into the target's existing one when there
    // is one, by the same "most advanced wins" rule the merge uses.
    const existing = await tx.requirementListing.findUnique({
      where: {
        requirement_id_listing_id: { requirement_id: targetRequirementId, listing_id: row.listing_id },
      },
      select: { id: true, status: true },
    });
    if (existing) {
      if (SHORTLIST_RANK[row.status] > SHORTLIST_RANK[existing.status]) {
        await tx.requirementListing.update({ where: { id: existing.id }, data: { status: row.status } });
      }
      await tx.requirementListing.delete({ where: { id: row.id } });
    } else {
      await tx.requirementListing.update({
        where: { id: row.id },
        data: { requirement_id: targetRequirementId },
      });
    }

    const where = { requirement_id: row.requirement_id, listing_id: row.listing_id };
    const [showings, offers] = await Promise.all([
      tx.showingRequest.updateMany({ where, data: { requirement_id: targetRequirementId } }),
      tx.offer.updateMany({ where, data: { requirement_id: targetRequirementId } }),
    ]);

    const moved = { showings: showings.count, offers: offers.count };
    await writeRequirementAudit(tx, {
      requirementId: targetRequirementId,
      actorId: actor.id,
      oldValue: { listing_id: row.listing_id, requirement_id: row.requirement_id },
      newValue: { listing_id: row.listing_id, requirement_id: targetRequirementId, moved },
    });

    return {
      listingId: row.listing_id,
      sourceRequirementId: row.requirement_id,
      targetRequirementId,
      moved,
      deduped: Boolean(existing),
    };
  });
}

// ---------------------------------------------------------------------------
// Read model: one requirement
// ---------------------------------------------------------------------------

export interface RequirementDetailContact {
  kind: string;
  /** Masked unless the actor may read this customer. */
  value: string;
  masked: boolean;
  isWhatsapp: boolean;
  isPrimary: boolean;
}

export interface RequirementDetail {
  id: string;
  status: RequirementStatus;
  createdAt: Date;
  qualifiedAt: Date | null;
  awaitingAdvisor: boolean;
  city: { id: string; name: string };
  customer: {
    id: string;
    fullName: string | null;
    preferredLanguage: string | null;
    preferredChannel: string | null;
    contacts: RequirementDetailContact[];
  };
  criteria: {
    purpose: ListingPurpose | null;
    propertyTypes: string[];
    subCityId: string | null;
    subCity: string | null;
    budgetMin: string | null;
    budgetMax: string | null;
    bedroomsMin: number | null;
    bathroomsMin: number | null;
    areaMin: number | null;
    areaMax: number | null;
    moveInFrom: string | null;
    moveInTo: string | null;
    occupantCount: number | null;
    notes: string | null;
  };
  currentAdvisor: { id: string; fullName: string | null } | null;
  closed: { at: Date; reason: RequirementCloseReason | null; note: string | null } | null;
  /** The listings already on the shortlist — what the brief was seeded from. */
  shortlist: Array<{ listingId: string; title: string; status: RequirementListingStatus }>;
  /**
   * What THIS actor may do to it, decided by the one matrix on the row's own
   * scope. The screen renders from these rather than from the role, so a button
   * is shown exactly when the action will be accepted.
   *
   * `qualify` is the one flag that is **more** than the matrix cell. The matrix
   * grants `requirement.qualify` to intake by scope alone (it is not
   * status-qualified the way `update_criteria` and `cancel` are, because
   * `qualifyRequirement` is also how an unassigned brief is retried), so asking
   * the cell about an `active` requirement says yes. The workflow's rule — "once
   * it is active, intake sees it read-only" — is a statement about the status, so
   * the flag is the cell AND `new`/`qualifying`: it means "show the Qualify
   * panel", which is what the screen needs from it.
   */
  can: {
    updateCriteria: boolean;
    qualify: boolean;
    assign: boolean;
    cancel: boolean;
    pause: boolean;
    resume: boolean;
    logActivity: boolean;
    reassign: boolean;
    shortlist: boolean;
    bookShowing: boolean;
    assignExecutor: boolean;
    rescheduleShowing: boolean;
    cancelShowing: boolean;
    draftOffer: boolean;
    /** P3.3: the customer has no app account, so an offer goes through the phone-OTP + SMS-link flow. */
    guestOffer: boolean;
    submitOffer: boolean;
    respondForCustomer: boolean;
    scheduleFollowUp: boolean;
    merge: boolean;
    moveListing: boolean;
    resolveListerTask: boolean;
  };
}

/**
 * One requirement, for the workspace header and the qualify panel.
 *
 * Authorized as `requirement.read` on the row's scope. Contacts are masked by
 * `customer.read` on the same scope — an advisor browsing a requirement that is
 * not theirs sees a masked number, an intake agent in the city sees the number
 * they have to dial.
 *
 * A merged requirement (`merged_into_id`) is returned as is, with its closed
 * state: an old link should explain itself rather than 404.
 */
export async function getRequirementDetail(
  requirementId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<RequirementDetail> {
  const facts = await requirementFacts(db, requirementId);
  assertCanRequirement(actor, 'requirement.read', facts);
  const scope = requirementScopeOf(facts);

  const row = await db.propertyRequirement.findUniqueOrThrow({
    where: { id: requirementId },
    select: {
      id: true,
      status: true,
      created_at: true,
      qualified_at: true,
      purpose: true,
      property_types: true,
      primary_sub_city_id: true,
      primary_sub_city: { select: { name: true } },
      budget_min: true,
      budget_max: true,
      bedrooms_min: true,
      bathrooms_min: true,
      area_min: true,
      area_max: true,
      move_in_from: true,
      move_in_to: true,
      occupant_count: true,
      notes: true,
      closed_at: true,
      close_reason: true,
      close_note: true,
      city: { select: { id: true, name: true } },
      current_advisor: { select: { id: true, full_name: true } },
      customer: {
        select: {
          id: true,
          full_name: true,
          preferred_language: true,
          preferred_channel: true,
          contacts: {
            orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
            select: { kind: true, value: true, is_whatsapp: true, is_primary: true },
          },
        },
      },
      listings: {
        orderBy: { created_at: 'desc' },
        take: 10,
        select: { status: true, listing: { select: { id: true, title: true } } },
      },
    },
  });

  const open = can(actor, 'customer.read', scope);
  const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    qualifiedAt: row.qualified_at,
    awaitingAdvisor: isAwaitingAdvisor({
      status: row.status,
      qualifiedAt: row.qualified_at,
      currentAdvisorId: row.current_advisor?.id ?? null,
    }),
    city: row.city,
    customer: {
      id: row.customer.id,
      fullName: row.customer.full_name,
      preferredLanguage: row.customer.preferred_language,
      preferredChannel: row.customer.preferred_channel,
      contacts: row.customer.contacts.map((c) => ({
        kind: c.kind,
        value: open ? c.value : maskContactValue(c.kind, c.value),
        masked: !open,
        isWhatsapp: c.is_whatsapp,
        isPrimary: c.is_primary,
      })),
    },
    criteria: {
      purpose: row.purpose,
      propertyTypes: row.property_types,
      subCityId: row.primary_sub_city_id,
      subCity: row.primary_sub_city?.name ?? null,
      budgetMin: row.budget_min?.toString() ?? null,
      budgetMax: row.budget_max?.toString() ?? null,
      bedroomsMin: row.bedrooms_min,
      bathroomsMin: row.bathrooms_min,
      areaMin: row.area_min,
      areaMax: row.area_max,
      moveInFrom: isoDate(row.move_in_from),
      moveInTo: isoDate(row.move_in_to),
      occupantCount: row.occupant_count,
      notes: row.notes,
    },
    currentAdvisor: row.current_advisor
      ? { id: row.current_advisor.id, fullName: row.current_advisor.full_name }
      : null,
    closed: row.closed_at
      ? { at: row.closed_at, reason: row.close_reason, note: row.close_note }
      : null,
    shortlist: row.listings.map((l) => ({ listingId: l.listing.id, title: l.listing.title, status: l.status })),
    can: {
      updateCriteria: can(actor, 'requirement.update_criteria', scope),
      qualify: can(actor, 'requirement.qualify', scope) && INTAKE_STATUSES.includes(row.status),
      assign: can(actor, 'requirement.assign', scope),
      cancel: can(actor, 'requirement.cancel', scope),
      pause: can(actor, 'requirement.pause', scope) && row.status === 'active',
      resume: can(actor, 'requirement.resume', scope) && row.status === 'paused',
      logActivity: can(actor, 'activity.log', scope),
      reassign: can(actor, 'requirement.reassign', scope),
      shortlist: can(actor, 'shortlist.write', scope),
      bookShowing: can(actor, 'showing.book', scope),
      assignExecutor: can(actor, 'showing.assign_executor', scope),
      rescheduleShowing: can(actor, 'showing.reschedule', scope),
      cancelShowing: can(actor, 'showing.cancel', scope),
      draftOffer: can(actor, 'offer.draft', scope),
      guestOffer:
        !scope.customerProfileId &&
        (row.status === 'active' || row.status === 'paused') &&
        can(actor, 'offer.guest_draft', scope),
      submitOffer: can(actor, 'offer.submit', scope),
      respondForCustomer: can(actor, 'offer.customer_side_respond', scope),
      scheduleFollowUp: can(actor, 'follow_up.schedule', scope),
      merge: can(actor, 'requirement.merge', scope),
      moveListing: can(actor, 'requirement.move_listing', scope),
      resolveListerTask: can(actor, 'lister_task.resolve', scope),
    },
  };
}
