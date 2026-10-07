/**
 * Advisor assignment — who owns a brief, and what happens when that has to
 * change (implementation plan Stage 2, Phase 2.5).
 *
 * ---------------------------------------------------------------------------
 * What this replaces
 * ---------------------------------------------------------------------------
 * | Gone | Here |
 * |---|---|
 * | `contact-attempts.ts#reassignLeadAdvisor` (a direct `owning_advisor_id` write + an audit row) | `reassignRequirement` (through `_assign_requirement_advisor`) |
 * | `advisor-ownership.ts#listCandidateAdvisors` (city tier only — the empty-picker defect, `docs/crm/03` §4) | `listCandidateAdvisors` (every tier the resolver has) |
 * | `advisor-ownership.ts#resolveOwningAdvisorId` (`resolve_offer_advisor`, which also wrote `Offer.assigned_advisor_id`) | `resolve_requirement_advisor`, called by `domain/requirements.ts#qualifyRequirement` |
 * | `advisor-ownership.ts#ensureCaseAccess` (role list + one ownership check) | `can()` on `requirementScopeOf` |
 * | nothing at all — blocking or revoking an advisor left every live case with them | `handleAdvisorAssignmentChange` |
 *
 * ---------------------------------------------------------------------------
 * `current_advisor_id` has exactly one writer, and it is not this file
 * ---------------------------------------------------------------------------
 * `_assign_requirement_advisor` (Phase 1.7) is it. It is optimistic
 * (`p_expected_current`), refuses an ineligible advisor
 * (`advisor_not_eligible`), refuses a closed requirement
 * (`requirement_closed`), files the `requirement_advisor_events` row, moves the
 * outgoing advisor's open follow-ups, and notifies. Nothing here writes the
 * column, and a review should reject any patch that does — it is the field
 * `workflow_diagnosis.md` §6.3 exists about ("two advisor fields that can
 * disagree"), and the whole point of the rewrite is that there is now one.
 *
 * The history is the `requirement_advisor_events` table, not an audit row.
 * `AuditAction.lead_advisor_reassigned` is a legacy value that Stage 2 enables
 * `trg_audit_legacy_actions` to reject, and the event table carries from, to,
 * reason, note and actor — strictly more than the audit row did.
 *
 * ---------------------------------------------------------------------------
 * Why reassignment needs a wider `ResourceScope` than anything before it
 * ---------------------------------------------------------------------------
 * `requirement.reassign` is the first row in the matrix whose cells ask about
 * the **current advisor** rather than about the requirement:
 *
 * - intake's cell is "only if current advisor blocked/revoked"
 *   (`scope_if_advisor_inactive`), which reads `currentAdvisorStatus`;
 * - `subcity_admin`'s is "advisors of own sub-city" (`subcity_advisors`), which
 *   reads `currentAdvisorSubCityId`.
 *
 * `requirementScopeOf` (Phase 2.4) carries neither — it has no reason to. Both
 * are loaded here and added to the scope, and both are **fail-closed**: a scope
 * missing `currentAdvisorStatus` denies intake outright, which is why this is
 * loaded in the same transaction as the write rather than inferred.
 */

import {
  prisma,
  type AdvisorChangeReason,
  type AssignmentStatus,
  type Prisma,
  type RequirementStatus,
} from '@Gezalink/database';

import { DomainError } from './errors';
import { assertCan, assertCouldAct, type Actor, type ResourceScope } from './permissions';
import { type Db } from './customers';
import {
  CLOSED_STATUSES,
  OPEN_STATUSES,
  requirementFacts,
  requirementScopeOf,
  type RequirementFacts,
} from './requirements';

function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx));
}

// ---------------------------------------------------------------------------
// SQL core wrappers
// ---------------------------------------------------------------------------

/**
 * The only writer of `property_requirements.current_advisor_id`.
 *
 * `expectedCurrent` is passed through as `p_expected_current`, which is what
 * turns two admins reassigning the same brief at once into one
 * `assignment_conflict` instead of one silent overwrite.
 */
async function assignAdvisor(
  tx: Db,
  requirementId: string,
  advisorId: string,
  reason: AdvisorChangeReason,
  actorId: string | null,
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

async function transitionRequirement(
  tx: Db,
  requirementId: string,
  to: RequirementStatus,
  actorId: string | null,
  note?: string | null,
): Promise<void> {
  await tx.$executeRaw`
    SELECT public._transition_requirement(
      ${requirementId}::uuid,
      ${to}::public."RequirementStatus",
      ${actorId}::uuid,
      ${null}::public."RequirementCloseReason",
      ${note ?? null}::text)`;
}

/** The resolver's tiered pick, or null when no advisor is active anywhere. */
async function resolveAdvisor(tx: Db, requirementId: string): Promise<string | null> {
  const rows = await tx.$queryRaw<Array<{ id: string | null }>>`
    SELECT public.resolve_requirement_advisor(${requirementId}::uuid) AS id`;
  return rows[0]?.id ?? null;
}

// ---------------------------------------------------------------------------
// The reassignment scope
// ---------------------------------------------------------------------------

/** What the matrix needs about the **outgoing** advisor. Null when there is none. */
interface CurrentAdvisorFacts {
  id: string | null;
  assignmentStatus: AssignmentStatus | null;
  subCityId: string | null;
  fullName: string | null;
}

async function currentAdvisorFacts(db: Db, advisorId: string | null): Promise<CurrentAdvisorFacts> {
  if (!advisorId) return { id: null, assignmentStatus: null, subCityId: null, fullName: null };
  const row = await db.profile.findUnique({
    where: { id: advisorId },
    select: {
      id: true,
      full_name: true,
      assignment_status: true,
      advisor: { select: { assigned_sub_city_id: true, assignment_status: true } },
    },
  });
  if (!row) return { id: advisorId, assignmentStatus: null, subCityId: null, fullName: null };
  return {
    id: row.id,
    fullName: row.full_name,
    /**
     * The **weaker** of the two statuses. `role-assignment.ts#setAssignment`
     * keeps `profiles.assignment_status` and the per-role row in step, but
     * `_active_advisor` requires BOTH to be `active`, so an advisor who is
     * inactive by either measure is inactive for the purposes of intake's
     * "only if current advisor blocked/revoked" cell. Reading only the profile
     * mirror would deny intake a reassignment the resolver has already stopped
     * routing work to.
     */
    assignmentStatus: weakerStatus(
      row.assignment_status,
      row.advisor?.assignment_status ?? null,
    ),
    subCityId: row.advisor?.assigned_sub_city_id ?? null,
  };
}

const STATUS_RANK: Record<AssignmentStatus, number> = { revoked: 0, blocked: 1, active: 2 };

function weakerStatus(a: AssignmentStatus, b: AssignmentStatus | null): AssignmentStatus {
  if (!b) return a;
  return STATUS_RANK[a] <= STATUS_RANK[b] ? a : b;
}

/** `requirementScopeOf`, plus the two outgoing-advisor facts §2.1 reassignment asks for. */
function reassignScope(f: RequirementFacts, advisor: CurrentAdvisorFacts): ResourceScope {
  return {
    ...requirementScopeOf(f),
    currentAdvisorStatus: advisor.assignmentStatus ?? undefined,
    currentAdvisorSubCityId: advisor.subCityId,
  };
}

// ---------------------------------------------------------------------------
// reassignRequirement
// ---------------------------------------------------------------------------

export interface ReassignRequirementResult {
  requirementId: string;
  fromAdvisorId: string | null;
  toAdvisorId: string;
}

/**
 * Move a brief from one advisor to another, by hand, with a reason.
 *
 * `manual_reassignment` **requires a note** — `ck_manual_reassign_note` on
 * `requirement_advisor_events` and `_assign_requirement_advisor` both enforce
 * it. It is validated here as well so the operator gets a field error rather
 * than a constraint name, and because the note is the only record of *why*: the
 * resolver is the default, and this is the explicit exception to it (§2.5, and
 * the advisor plan's "resolver by default, override with a mandatory reason").
 *
 * `expectedCurrent` is the advisor the **UI** read, so a stale picker loses
 * rather than overwrites. Passing `undefined` means "whatever the row says
 * now", which is what a server-side composer wants; passing `null` means "I
 * expect nobody to own it".
 *
 * No self-reassignment: `requirement.reassign`'s advisor cell is `–` ("no
 * self-reassign"), so an advisor handing their own case to somebody else is
 * refused by the matrix without a special case here. A **city admin** who
 * happens to be an advisor is still judged on their own role column, which is
 * `scope`.
 */
export async function reassignRequirement(
  requirementId: string,
  toAdvisorId: string,
  note: string | null | undefined,
  actor: Actor,
  opts: { expectedCurrent?: string | null } = {},
  db?: Db,
): Promise<ReassignRequirementResult> {
  const trimmed = note?.trim() || null;
  if (!trimmed) {
    throw new DomainError('reassignment_note_required', {
      detail: 'a manual reassignment records why the resolver was overridden',
    });
  }

  return inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    const advisor = await currentAdvisorFacts(tx, facts.currentAdvisorId);
    assertCan(actor, 'requirement.reassign', reassignScope(facts, advisor));

    if (CLOSED_STATUSES.includes(facts.status)) {
      throw new DomainError('requirement_closed', { detail: `requirement ${facts.id} is ${facts.status}` });
    }
    if (facts.currentAdvisorId === toAdvisorId) {
      throw new DomainError('advisor_unchanged', { detail: `requirement ${facts.id}` });
    }

    const expected = opts.expectedCurrent === undefined ? facts.currentAdvisorId : opts.expectedCurrent;
    await assignAdvisor(tx, requirementId, toAdvisorId, 'manual_reassignment', actor.id, {
      note: trimmed,
      expectedCurrent: expected,
    });

    /**
     * A brief that was `paused` for want of an advisor is resumed by the
     * reassignment that gives it one — the pause was never about the customer.
     * `handleAdvisorAssignmentChange` is what put it there (see below), and
     * leaving it paused would mean an admin who fixed the problem still had to
     * go and press Resume on a screen that does not say why.
     *
     * Only from `paused`: `new` and `qualifying` are intake's, and activating
     * them here would skip qualification.
     */
    if (facts.status === 'paused') {
      await transitionRequirement(tx, requirementId, 'active', actor.id, 'resumed by reassignment');
    }

    return { requirementId, fromAdvisorId: facts.currentAdvisorId, toAdvisorId };
  });
}

// ---------------------------------------------------------------------------
// listCandidateAdvisors
// ---------------------------------------------------------------------------

/** The resolver's four tiers, as the picker labels them. */
export type AdvisorTier = 'continuity' | 'sub_city' | 'city' | 'platform';

const TIERS: readonly AdvisorTier[] = ['continuity', 'sub_city', 'city', 'platform'];

export const ADVISOR_TIER_LABELS: Record<AdvisorTier, string> = {
  continuity: 'Already working with this customer',
  sub_city: 'Serves this sub-city',
  city: 'Serves this city',
  platform: 'Available platform-wide',
};

export interface CandidateAdvisor {
  id: string;
  fullName: string | null;
  tier: AdvisorTier;
  tierLabel: string;
  /** Live requirements (`new`/`qualifying`/`active`/`paused`) this advisor already owns. */
  load: number;
  subCityId: string | null;
  subCityName: string | null;
  /** True for the advisor who currently owns this requirement. */
  isCurrent: boolean;
}

/**
 * Every advisor this requirement could be handed to, best tier first, then
 * least loaded.
 *
 * **Reads `_requirement_advisor_candidates`, which is the same function
 * `resolve_requirement_advisor` picks from** (Phase 2.5's migration). That is
 * the whole fix for `docs/crm/03` §4: the old picker queried the listing's city
 * and nothing else, so a city with no provisioned advisors showed an empty
 * override list while the automatic resolver would happily have found somebody
 * on the platform tier. "Resolver by default, override with a mandatory reason"
 * is only true when both see the same universe, and the only way to guarantee
 * that is for there to be one query.
 *
 * Fails loudly, unlike its predecessor, which swallowed every error and
 * returned `[]` — "a picker with no options is a worse failure than a missing
 * one", said the comment above the `catch` that produced exactly that.
 */
export async function listCandidateAdvisors(
  requirementId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<CandidateAdvisor[]> {
  // A list, not a row: the capability is checked here and the candidate set is
  // the requirement's own, so there is no out-of-scope row to leak.
  assertCouldAct(actor, 'requirement.reassign');

  const facts = await requirementFacts(db, requirementId);
  const advisor = await currentAdvisorFacts(db, facts.currentAdvisorId);
  assertCan(actor, 'requirement.reassign', reassignScope(facts, advisor));

  return loadCandidates(db, requirementId, facts.currentAdvisorId);
}

/**
 * The same picker, for the actor who is **assigning** rather than reassigning:
 * intake qualifying a brief that has no advisor yet.
 *
 * `listCandidateAdvisors` is gated on `requirement.reassign`, whose intake cell
 * is "only if current advisor blocked/revoked" — and a requirement in
 * `new`/`qualifying` has no current advisor to be blocked, so the picker would
 * be refused to exactly the role that needs it at exactly the moment it needs
 * it. The row `qualifyRequirement` itself checks before it will take an
 * `advisorId` is `requirement.assign` (intake: scope; super_admin: yes), so this
 * asks that one, on the same facts.
 *
 * `suggestedAdvisorId` is `resolve_requirement_advisor`'s own pick — what
 * `qualifyRequirement` would assign if the caller named nobody. It is asked of
 * the resolver rather than inferred from the list's order, so "the default" the
 * form shows is by construction the default the server applies.
 */
export async function listAssignmentCandidates(
  requirementId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<{ candidates: CandidateAdvisor[]; suggestedAdvisorId: string | null }> {
  assertCouldAct(actor, 'requirement.assign');
  const facts = await requirementFacts(db, requirementId);
  assertCan(actor, 'requirement.assign', requirementScopeOf(facts));
  if (CLOSED_STATUSES.includes(facts.status)) {
    throw new DomainError('requirement_closed', { detail: `requirement ${facts.id} is ${facts.status}` });
  }

  const [candidates, suggestedAdvisorId] = await Promise.all([
    loadCandidates(db, requirementId, facts.currentAdvisorId),
    resolveAdvisor(db, requirementId),
  ]);
  return { candidates, suggestedAdvisorId };
}

async function loadCandidates(
  db: Db,
  requirementId: string,
  currentAdvisorId: string | null,
): Promise<CandidateAdvisor[]> {
  const rows = await db.$queryRaw<Array<{ advisor_id: string; advisor_tier: number; advisor_load: number }>>`
    SELECT advisor_id, advisor_tier, advisor_load
      FROM public._requirement_advisor_candidates(${requirementId}::uuid)`;
  if (rows.length === 0) return [];

  const places = await db.advisorProfile.findMany({
    where: { id: { in: rows.map((r) => r.advisor_id) } },
    select: {
      id: true,
      assigned_sub_city_id: true,
      assigned_sub_city: { select: { name: true } },
      profile: { select: { full_name: true } },
    },
  });
  const byId = new Map(places.map((p) => [p.id, p]));

  return rows.map((r) => {
    const place = byId.get(r.advisor_id);
    const tier = TIERS[r.advisor_tier] ?? 'platform';
    return {
      id: r.advisor_id,
      fullName: place?.profile.full_name ?? null,
      tier,
      tierLabel: ADVISOR_TIER_LABELS[tier],
      load: Number(r.advisor_load),
      subCityId: place?.assigned_sub_city_id ?? null,
      subCityName: place?.assigned_sub_city.name ?? null,
      isCurrent: r.advisor_id === currentAdvisorId,
    };
  });
}

// ---------------------------------------------------------------------------
// handleAdvisorAssignmentChange
// ---------------------------------------------------------------------------

export interface AdvisorAssignmentChangeResult {
  advisorId: string;
  status: AssignmentStatus;
  /** Requirements moved to another advisor. */
  reassigned: Array<{ requirementId: string; toAdvisorId: string }>;
  /** `active` requirements parked because no other advisor could be found. */
  paused: string[];
  /**
   * Live requirements left with the inactive advisor because there was no
   * candidate **and** no legal pause: `new` / `qualifying` are intake's (and
   * `paused` is already there). They surface in
   * {@link listRequirementsNeedingReassignment}.
   */
  stranded: string[];
}

/**
 * React to an advisor's `assignment_status` changing.
 *
 * Called from `role-assignment.ts#setAssignment`, **after** it has authorized
 * the change and committed it. There is deliberately no `can()` call here: this
 * is the consequence of an already-authorized act, not a reassignment request
 * of its own, and asking `requirement.reassign` per row would refuse a
 * `city_admin` revoking an advisor whose briefs sit in another city — stranding
 * exactly the cases the revocation was meant to free. The acting admin is still
 * recorded as `actor_id` on every `requirement_advisor_events` row, so the
 * trail names a person rather than "the system".
 *
 * `revoked` — the advisor is gone. Every live requirement is re-resolved and
 * handed on (`advisor_revoked`). Where the resolver finds nobody, an `active`
 * requirement is `paused`: it is the one status that says "live, but not being
 * worked", and `active → paused` is the only legal edge out of `active` that is
 * not terminal (Phase 1.6's `workflow_transitions`).
 *
 * `blocked` — **nothing moves**. `AssignmentStatus`'s own semantics are "no
 * *new* work, existing work continues" (`permissions.ts`, and
 * `getBlockImpact`'s "In-flight work is respected (not reassigned)"), and the
 * resolver already skips blocked advisors because `_active_advisor` requires
 * `active`. Reassigning here would make a block indistinguishable from a
 * revocation.
 *
 * `active` — nothing moves either. A re-activated advisor does not get their
 * old cases back: they were handed to named people who have since worked them,
 * and taking them away again is a second unexplained reassignment. §2.1's
 * "Previous owner after reassignment" rule runs in both directions.
 */
export async function handleAdvisorAssignmentChange(
  advisorId: string,
  newStatus: AssignmentStatus,
  opts: { actorId?: string | null } = {},
  db?: Db,
): Promise<AdvisorAssignmentChangeResult> {
  const empty: AdvisorAssignmentChangeResult = {
    advisorId,
    status: newStatus,
    reassigned: [],
    paused: [],
    stranded: [],
  };
  if (newStatus !== 'revoked') return empty;

  return inTx(db, async (tx) => {
    const live = await tx.propertyRequirement.findMany({
      where: { current_advisor_id: advisorId, status: { in: [...OPEN_STATUSES] } },
      orderBy: { created_at: 'asc' },
      select: { id: true, status: true },
    });

    const result: AdvisorAssignmentChangeResult = { ...empty, reassigned: [], paused: [], stranded: [] };

    for (const req of live) {
      // Per requirement, because the resolver's tiers are per requirement: the
      // continuity tier asks about *this* customer's other briefs, so one
      // advisor's caseload can legitimately scatter across several successors.
      const next = await resolveAdvisor(tx, req.id);
      if (next && next !== advisorId) {
        await assignAdvisor(tx, req.id, next, 'advisor_revoked', opts.actorId ?? null, {
          note: null,
          expectedCurrent: advisorId,
        });
        result.reassigned.push({ requirementId: req.id, toAdvisorId: next });
        continue;
      }

      if (req.status === 'active') {
        await transitionRequirement(
          tx,
          req.id,
          'paused',
          opts.actorId ?? null,
          'advisor access revoked and no other advisor is available',
        );
        result.paused.push(req.id);
      } else {
        result.stranded.push(req.id);
      }
    }

    return result;
  });
}

// ---------------------------------------------------------------------------
// The "Needs reassignment" list
// ---------------------------------------------------------------------------

export interface NeedsReassignmentRow {
  requirementId: string;
  status: RequirementStatus;
  cityId: string;
  subCityId: string | null;
  customer: { id: string; fullName: string | null };
  advisor: { id: string; fullName: string | null; assignmentStatus: AssignmentStatus | null };
  lastActivityAt: Date;
}

/**
 * "The owner is not an active advisor", the way `_active_advisor` asks it: both
 * the profile mirror and the per-role row have to be `active`, and the profile
 * must not be deleted. Shared by the "Needs reassignment" list and the
 * requirements oversight filter so the two can never disagree about what
 * "needs reassignment" means. A paused requirement stranded by a revocation is
 * the same thing — `ck_req_owner_when_live` keeps its (now inactive) advisor on
 * the row, so no separate "paused without candidate" branch is needed.
 */
export const ADVISOR_INACTIVE_WHERE: Prisma.PropertyRequirementWhereInput = {
  current_advisor_id: { not: null },
  OR: [
    { current_advisor: { assignment_status: { not: 'active' } } },
    { current_advisor: { advisor: { assignment_status: { not: 'active' } } } },
    { current_advisor: { advisor: null } },
    { current_advisor: { deleted_at: { not: null } } },
  ],
};

/**
 * Live requirements whose current advisor is no longer an active advisor.
 *
 * §2.5 says a requirement with no available advisor "appears in the admin
 * 'Needs reassignment' list" and does not say where that list comes from. It is
 * **derived**, not stored, for the reason `workflow_diagnosis.md` §4 gives about
 * the SLA: a flag written by a cascade is a second source of truth, and this
 * one would go stale the moment an advisor was re-activated by hand. The
 * predicate is "the owner is not `_active_advisor`", which is exactly why the
 * resolver skips them.
 *
 * Scoped by the actor's own `requirement.reassign` reach, applied **in the
 * query** rather than per row (`domain/permissions.ts`): a `city_admin` sees
 * their city's, a `subcity_admin` sees the briefs owned by the advisors they
 * provision, a `super_admin` sees all of them. An advisor gets nothing — their
 * cell on that row is `–`.
 */
export async function listRequirementsNeedingReassignment(
  actor: Actor,
  opts: { limit?: number } = {},
  db: Db = prisma,
): Promise<NeedsReassignmentRow[]> {
  assertCouldAct(actor, 'requirement.reassign');

  const scope = reassignScopeWhere(actor);
  if (scope === null) return [];

  const rows = await db.propertyRequirement.findMany({
    where: {
      status: { in: [...OPEN_STATUSES] },
      ...ADVISOR_INACTIVE_WHERE,
      AND: [scope],
    },
    orderBy: { last_activity_at: 'asc' },
    take: Math.min(Math.max(opts.limit ?? 100, 1), 300),
    select: {
      id: true,
      status: true,
      city_id: true,
      primary_sub_city_id: true,
      last_activity_at: true,
      customer: { select: { id: true, full_name: true } },
      current_advisor: {
        select: {
          id: true,
          full_name: true,
          assignment_status: true,
          advisor: { select: { assignment_status: true } },
        },
      },
    },
  });

  return rows.map((r) => ({
    requirementId: r.id,
    status: r.status,
    cityId: r.city_id,
    subCityId: r.primary_sub_city_id,
    customer: { id: r.customer.id, fullName: r.customer.full_name },
    advisor: {
      id: r.current_advisor?.id ?? '',
      fullName: r.current_advisor?.full_name ?? null,
      assignmentStatus: r.current_advisor
        ? weakerStatus(r.current_advisor.assignment_status, r.current_advisor.advisor?.assignment_status ?? null)
        : null,
    },
    lastActivityAt: r.last_activity_at,
  }));
}

/**
 * `requirement.reassign`'s scope as a `where` fragment. `null` means "this role
 * holds the grant nowhere", which is a shorter answer than a predicate matching
 * nothing and lets the caller skip the query entirely.
 *
 * `subcity_admin` is the interesting one: its cell is **advisors of own
 * sub-city**, not requirements of own sub-city, so the filter is on the
 * advisor's `assigned_sub_city_id` rather than on the brief's. A brief filed in
 * another sub-city but owned by one of their advisors is theirs to move; one in
 * their sub-city owned by somebody else's advisor is not.
 */
function reassignScopeWhere(actor: Actor): Record<string, unknown> | null {
  switch (actor.role) {
    case 'super_admin':
      return {};
    case 'city_admin':
      return { city_id: { in: [...(actor.cityIds ?? [])] } };
    case 'subcity_admin':
      return {
        current_advisor: { advisor: { assigned_sub_city_id: { in: [...(actor.subCityIds ?? [])] } } },
      };
    case 'intake_agent':
      // Intake's cell is "only if current advisor blocked/revoked", which is
      // precisely the predicate this list already applies.
      return { city_id: { in: [...(actor.cityIds ?? [])] } };
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export interface AdvisorHistoryEntry {
  id: string;
  from: { id: string; fullName: string | null } | null;
  to: { id: string; fullName: string | null } | null;
  reason: string;
  note: string | null;
  /** `null` is the system resolver. */
  actor: { id: string; fullName: string | null } | null;
  at: Date;
}

/**
 * Who owned the requirement, when and why — `requirement_advisor_events`,
 * newest first, for the workspace's history drawer. Read-authorized as
 * `requirement.read`, so it is visible to exactly the people who can open the
 * requirement.
 */
export async function getAdvisorHistory(
  requirementId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<AdvisorHistoryEntry[]> {
  const facts = await requirementFacts(db, requirementId);
  assertCan(actor, 'requirement.read', requirementScopeOf(facts));
  const rows = await db.requirementAdvisorEvent.findMany({
    where: { requirement_id: requirementId },
    orderBy: { created_at: 'desc' },
    take: 100,
    select: {
      id: true,
      reason: true,
      note: true,
      created_at: true,
      from_advisor: { select: { id: true, full_name: true } },
      to_advisor: { select: { id: true, full_name: true } },
      actor: { select: { id: true, full_name: true } },
    },
  });
  const who = (p: { id: string; full_name: string | null } | null) => (p ? { id: p.id, fullName: p.full_name } : null);
  return rows.map((r) => ({
    id: r.id,
    from: who(r.from_advisor),
    to: who(r.to_advisor),
    reason: r.reason,
    note: r.note,
    actor: who(r.actor),
    at: r.created_at,
  }));
}
