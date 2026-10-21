/**
 * The one server-side authorization source (implementation plan Stage 2, Phase
 * 2.1). Route rules (`apps/portal/lib/route-rules.ts`) and the sidebar become
 * UX only: they decide what a role is *shown*, never what it may *do*.
 *
 * ---------------------------------------------------------------------------
 * Why this file is pure
 * ---------------------------------------------------------------------------
 * No `'use server'`, no Prisma, no Next import. `can()` is a synchronous
 * function over two plain objects, so `__tests__/permissions.test.ts` can
 * iterate the exported matrix row × column without a database, and so the same
 * matrix can be evaluated inside a Prisma transaction without a second round
 * trip. Loading the facts (`ResourceScope`) is the caller's job; deciding is
 * this file's job, and those two must not be interleaved.
 *
 * ---------------------------------------------------------------------------
 * The three authorization layers, and which one this is
 * ---------------------------------------------------------------------------
 * 1. **This matrix** — *who* may do a thing: role, scope, and the relationships
 *    the target model makes authoritative (requirement ownership, showing
 *    execution, agreement capture, deal closing). Denial is `FORBIDDEN`.
 * 2. **Domain preconditions** — *whether the thing is possible right now*, when
 *    the failure has its own API error code the clients map copy for:
 *    `executor_frozen`, `requirement_not_active`, `executor_not_eligible`,
 *    `offer_not_accepted`, `code_mismatch`. Those stay in `domain/*.ts`, never
 *    here, because collapsing them into `FORBIDDEN` would change six client-side
 *    copy maps (Stage 2 architecture rule 4).
 * 3. **SQL gates** — the enforcement point for anything reachable from mobile:
 *    `_require_showing_executor`, `_require_agreement_capturer`,
 *    `_designated_closer`, `_executor_candidates`, the Phase 1.6 transition
 *    guards. A grant here is never a substitute for one of those; `apps/api`
 *    request paths still go through `withUser()` so `auth.uid()` resolves.
 *
 * The matrix deliberately *mirrors* layer 3 rather than relaxing it. Where the
 * two could disagree, SQL wins and this file is the one that was wrong.
 *
 * ---------------------------------------------------------------------------
 * Reading the matrix
 * ---------------------------------------------------------------------------
 * `PERMISSION_MATRIX` is the stage-2.md §2.1 table transcribed cell for cell:
 * one entry per action, nine cells per entry in the document's column order
 * (`COLUMNS`). Every cell is explicit — there is no "missing means deny",
 * because a silently absent cell is exactly the defect this phase removes.
 *
 * Columns come in two kinds:
 *
 * - **Role columns** (`intake_agent` … `city_finance`) apply only when the
 *   actor holds that role.
 * - **Relational columns** (`customer`, `property_side`, `executor`) apply to
 *   whoever stands in that relationship to the resource, whatever their role.
 *   Every rule in them therefore re-tests the relationship itself; none of them
 *   is a bare `ALWAYS` (`permissions.test.ts` asserts this), or an unrelated
 *   actor would inherit the grant.
 *
 * `can()` returns true when **any** applicable cell grants — an advisor who is
 * also the assigned executor gets both columns — except that a `VETO` cell on
 * the actor's own role column denies outright. `VETO` is the matrix's bold
 * **never** / **no**: D4's "the advisor never acts for the property side" and
 * D6's "super_admin is no longer an implicit executor" are prohibitions, not
 * absent grants, and must survive an actor who matches some other column.
 *
 * ---------------------------------------------------------------------------
 * Deliberate precisions on stage-2.md §2.1 (each one narrows, never widens)
 * ---------------------------------------------------------------------------
 * 1. **`agreement.tenant_signed` is `filled_by_id` only**, not "when capturer".
 *    The grouped row `agreement.create / fill / tenant_signed` reads as one
 *    grant, but D10 rule 3's step table and the function that actually enforces
 *    it — `_require_agreement_capturer(p_agreement, 'tenant_signed')`, migration
 *    `20261002190000_workflow_sql_core` — gate `edit` and `tenant_signed` on
 *    `auth.uid() = filled_by_id`. Only `create` takes any capturer. A tenant
 *    signature takes the 72h hard reserve, so the narrower reading is also the
 *    one that closes defect §6.12.
 * 2. **The `executor` relational column additionally requires an executing
 *    role** (`advisor`, `local_broker`, `subcity_admin`, `city_admin`), because
 *    `_require_showing_executor` does. Being `executor_id` while holding no
 *    executing role cannot happen through `_assign_showing_executor`; if it ever
 *    does, both layers refuse.
 * 3. **"via entry RPCs" cells are not grants** (`RPC_ONLY`). `customer.create`,
 *    `customer.find` and `requirement.create` for a customer happen inside
 *    `SECURITY DEFINER` functions keyed on `_actor_customer()` /
 *    `_find_or_create_customer`, which authorize in SQL. `can()` returns false
 *    so no portal action can reach them on a customer's behalf by accident.
 * 4. **"system only" rows deny every principal** (`SYSTEM`).
 *    `requirement.fulfill` is written by finance verification and
 *    `requirement.expire` by cron, both through `_transition_requirement` with
 *    no human actor to authorize.
 * 5. **Status qualifiers that scope the grant are evaluated here**
 *    ("scope while `new`/`qualifying`", "owner while `active`/`paused`", "own,
 *    before `in_progress`"). Lifecycle qualifiers that carry their own error
 *    code are not — see layer 2 above.
 * 6. `city_finance` on `deal.verify` / `deal.reject` / `deal.finance` is `✓` in
 *    the document, i.e. **not** city-scoped, while its oversight read is
 *    "deal-linked only". Transcribed as written; `finance.ts` keeps its own
 *    per-deal city check. Flagged rather than silently tightened.
 *
 * ---------------------------------------------------------------------------
 * Scope is fail-closed
 * ---------------------------------------------------------------------------
 * A `SCOPE` cell needs the scoping id to be present *and* to match. A
 * `ResourceScope` that omits `cityId` denies a city-scoped role; one that omits
 * `subCityId` denies a `subcity_admin`. Callers load both whenever the resource
 * has both (a showing knows its listing's sub-city and city). `super_admin` is
 * the only unscoped role.
 */

import { appError, type AppError } from '../errors';

// ---------------------------------------------------------------------------
// Actor
// ---------------------------------------------------------------------------

/**
 * Every `UserRole` value that can reach an authorization decision.
 */
export type ActorRole =
  | 'super_admin'
  | 'city_admin'
  | 'city_finance'
  | 'subcity_admin'
  | 'intake_agent'
  | 'advisor'
  | 'local_broker'
  | 'tenant';

export type AssignmentStatusValue = 'active' | 'blocked' | 'revoked';

export type RequirementStatusValue =
  | 'new'
  | 'qualifying'
  | 'active'
  | 'paused'
  | 'fulfilled'
  | 'cancelled'
  | 'expired';

export type ShowingStatusValue =
  | 'requested'
  | 'confirmed'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export interface Actor {
  /** `profiles.id`. */
  id: string;
  role: ActorRole;
  /**
   * `profiles.assignment_status`. `revoked` is a hard block on everything,
   * reads included. `blocked` means "no new work, existing work continues"
   * (`AssignmentStatus` semantics, Phase 2.5), so it keeps read actions and
   * loses every write — which is what makes the middleware's read-only
   * pass-through for blocked staff true at the action layer too.
   */
  assignmentStatus: AssignmentStatusValue;
  /**
   * Cities this actor's role scope covers. `intake_agent`:
   * `intake_city_assignments` (the document's `intake_city_assignments`).
   * `city_admin` / `city_finance`: their single assigned city. `advisor`: the
   * city of their `assigned_sub_city`, which is what makes cover-advisor
   * executor eligibility city-wide.
   */
  cityIds?: readonly string[];
  /**
   * Sub-cities this actor's role scope covers. `subcity_admin`:
   * `assigned_sub_city_id`. `advisor`: `assigned_sub_city_id`.
   */
  subCityIds?: readonly string[];
  /** `local_broker_profiles.tier = 'premium'` — the only broker tier that executes or closes. */
  isPremiumBroker?: boolean;
  /**
   * `profiles.is_owner` — the self-serve owner capability flag (a tenant who lists their own
   * property). Only `loadActor` sets it; an actor built from the session profile alone has none,
   * so `owner_capability` cells deny it (fail-closed).
   */
  isOwner?: boolean;
}

// ---------------------------------------------------------------------------
// ResourceScope
// ---------------------------------------------------------------------------

/**
 * The facts about the target row that the matrix decides on. Loaded by the
 * caller (usually in the same transaction as the write) and never fetched here.
 *
 * The first seven fields are Phase 2.1's own list. The rest are the facts rows
 * already present in that table need in order to be decidable at all — each one
 * is annotated with the row that requires it.
 */
export interface ResourceScope {
  /** The resource's city (`listings.sub_city.city_id`, `property_requirements.city_id`). */
  cityId?: string | null;
  /** The resource's sub-city. */
  subCityId?: string | null;
  /** `property_requirements.current_advisor_id` — the only ownership field. */
  currentAdvisorId?: string | null;
  /**
   * For a resource that spans several requirements (`customer.read`'s 360
   * view): every advisor currently owning one of them. An advisor owning any
   * of the customer's live requirements may read the customer.
   */
  currentAdvisorIds?: readonly string[] | null;
  /** `property_requirements.status`, for the "while new/qualifying" style cells. */
  requirementStatus?: RequirementStatusValue | null;
  /** `coalesce(listings.local_broker_id, listings.owner_id)` — the property side. */
  listingResponderId?: string | null;
  /** `customers.profile_id` — who the customer *is*, for the "own" cells. */
  customerProfileId?: string | null;
  /** `showing_requests.executor_id` — the assignment that authorizes execution (D6). */
  executorId?: string | null;

  /**
   * `showing_requests.status`. Needed by `showing.cancel`'s customer cell
   * ("own, before `in_progress`").
   */
  showingStatus?: ShowingStatusValue | null;
  /**
   * The current advisor's `assignment_status`. Needed by
   * `requirement.reassign`'s intake cell ("only if current advisor
   * blocked/revoked").
   */
  currentAdvisorStatus?: AssignmentStatusValue | null;
  /**
   * The current advisor's `assigned_sub_city_id`. Needed by
   * `requirement.reassign`'s `subcity_admin` cell ("advisors of own sub-city" —
   * the people they provision).
   */
  currentAdvisorSubCityId?: string | null;
  /** `follow_ups.assigned_to_id`. Needed by `follow_up.complete` ("assignee"). */
  assigneeId?: string | null;
  /** `agreements.filled_by_id` — the capturer who owns the record (D10 rule 3). */
  filledById?: string | null;
  /** `_designated_closer(listing)` — the one authority that finalizes (D10 rule 4). */
  designatedCloserId?: string | null;
  /**
   * `_agreement_capturers(offer)` profile ids. Fail-closed: absent means no
   * capturer cell can grant, so a caller that forgets to load it gets
   * `FORBIDDEN` rather than a wrong allow.
   */
  capturerIds?: readonly string[] | null;
  /** True when the row being read belongs to a deal — `city_finance`'s oversight read. */
  dealLinked?: boolean | null;
  /** `calendar_slots.owner_id`, for `calendar.manage_own`. Absent means "my own calendar". */
  calendarOwnerId?: string | null;
}

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

/** stage-2.md §2.1 column order. The nine-cell rows below read left to right. */
export const COLUMNS = [
  'intake_agent',
  'advisor',
  'subcity_admin',
  'city_admin',
  'super_admin',
  'customer',
  'property_side',
  'executor',
  'city_finance',
] as const;

export type Column = (typeof COLUMNS)[number];

/** Columns that apply by role. */
export const ROLE_COLUMNS = [
  'intake_agent',
  'advisor',
  'subcity_admin',
  'city_admin',
  'super_admin',
  'city_finance',
] as const satisfies readonly Column[];

/** Columns that apply by relationship to the resource, whatever the role. */
export const RELATIONAL_COLUMNS = ['customer', 'property_side', 'executor'] as const satisfies readonly Column[];

const ROLES_BY_COLUMN: Record<(typeof ROLE_COLUMNS)[number], readonly ActorRole[]> = {
  intake_agent: ['intake_agent'],
  advisor: ['advisor'],
  subcity_admin: ['subcity_admin'],
  city_admin: ['city_admin'],
  super_admin: ['super_admin'],
  city_finance: ['city_finance'],
};

/** Roles `_require_showing_executor` admits. Being assigned is the authorization; this is eligibility. */
export const EXECUTING_ROLES: readonly ActorRole[] = ['advisor', 'local_broker', 'subcity_admin', 'city_admin'];

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export type RuleKind =
  /** `–` in the table: this principal has no grant on this row. */
  | 'deny'
  /** The matrix's bold **never** / **no**: a prohibition that outranks every other column. */
  | 'veto'
  /** The row is written by the system (cron, finance verification), never by a principal. */
  | 'system'
  /** Authorized inside a `SECURITY DEFINER` entry RPC, not by this matrix. */
  | 'rpc_only'
  /** `✓` — unconditional for this principal. */
  | 'always'
  /** The role's own scope contains the resource. */
  | 'scope'
  /** Scope, and the requirement is in one of `statuses`. */
  | 'scope_while'
  /** The actor is the requirement's `current_advisor_id`. */
  | 'advisor_owner'
  /** Owner, and the requirement is in one of `statuses`. */
  | 'advisor_owner_while'
  /** Owner, or any active advisor in the listing's city (D6 cover advisor). */
  | 'advisor_owner_or_cover'
  /** Intake may reassign only around a blocked or revoked advisor. */
  | 'scope_if_advisor_inactive'
  /** A `subcity_admin` over the advisors of their own sub-city. */
  | 'subcity_advisors'
  /** The actor is the customer this resource belongs to. */
  | 'customer_self'
  /** The customer, while the showing has not started. */
  | 'customer_self_before_start'
  /** The actor is the listing's responder, `coalesce(local_broker_id, owner_id)`. */
  | 'property_side'
  /**
   * The responder, AND a role the portal lets manage listings (broker or staff). The admin
   * listing actions were never open to a tenant owner (`ensureListingActor`), so a plain
   * `property_side` would widen them.
   */
  | 'property_side_lister'
  /** The actor is the assigned executor and holds an executing role. */
  | 'executor'
  /** The actor is the follow-up's assignee. */
  | 'assignee'
  /** The actor is `agreements.filled_by_id`. */
  | 'filled_by'
  /** `filled_by_id`, or the listing's designated closer (D10 rule 3). */
  | 'filled_by_or_closer'
  /** The actor is in `_agreement_capturers(offer)`. */
  | 'capturer'
  /** The actor is `_designated_closer(listing)`. */
  | 'designated_closer'
  /** A premium broker — code custody, which is a role capability, not a per-row one. */
  | 'premium_broker'
  /** A premium broker who is the listing's responder. */
  | 'premium_broker_listing'
  /** A premium broker who is the assigned executor. */
  | 'premium_broker_executor'
  /** A premium broker who is a capturer of this agreement. */
  | 'premium_broker_capturer'
  /** A premium broker who is the designated closer. */
  | 'premium_broker_closer'
  /** `city_finance` reading a row attached to a deal. */
  | 'deal_linked'
  /** The actor carries the `profiles.is_owner` capability flag (self-serve owner listing). */
  | 'owner_capability'
  /** The actor's own calendar. */
  | 'own_calendar'
  /** A broker's own calendar, managed from partner-app. */
  | 'broker_own_calendar';

export interface Rule {
  kind: RuleKind;
  /** Requirement statuses the grant is limited to (`scope_while`, `advisor_owner_while`). */
  statuses?: readonly RequirementStatusValue[];
  /** The document's parenthetical for this cell, kept verbatim where it carries meaning. */
  note?: string;
}

const NO: Rule = { kind: 'deny' };
const YES: Rule = { kind: 'always' };
const SCOPE: Rule = { kind: 'scope' };
const OWNER: Rule = { kind: 'advisor_owner' };
const SELF: Rule = { kind: 'customer_self' };
const PROP: Rule = { kind: 'property_side' };
const PROP_LISTER: Rule = { kind: 'property_side_lister' };
const EXEC: Rule = { kind: 'executor' };
const ASSIGNEE: Rule = { kind: 'assignee' };
const FILLED: Rule = { kind: 'filled_by' };
const FILLED_OR_CLOSER: Rule = { kind: 'filled_by_or_closer' };
const CAPTURER: Rule = { kind: 'capturer' };
const CLOSER: Rule = { kind: 'designated_closer' };
const PB: Rule = { kind: 'premium_broker' };
const PB_LISTING: Rule = { kind: 'premium_broker_listing' };
const PB_EXEC: Rule = { kind: 'premium_broker_executor' };
const PB_CAPTURER: Rule = { kind: 'premium_broker_capturer' };
const PB_CLOSER: Rule = { kind: 'premium_broker_closer' };
const DEAL_LINKED: Rule = { kind: 'deal_linked' };
const OWNER_CAP: Rule = { kind: 'owner_capability' };
const OWN_CAL: Rule = { kind: 'own_calendar' };
const BROKER_CAL: Rule = { kind: 'broker_own_calendar' };
const COVER: Rule = { kind: 'advisor_owner_or_cover' };
const SUBCITY_ADVISORS: Rule = { kind: 'subcity_advisors' };
const INTAKE_REASSIGN: Rule = { kind: 'scope_if_advisor_inactive' };
const SELF_BEFORE_START: Rule = { kind: 'customer_self_before_start' };
const SYSTEM: Rule = { kind: 'system' };
const RPC_ONLY: Rule = { kind: 'rpc_only' };
const NEVER: Rule = { kind: 'veto' };

const INTAKE_STATUSES = ['new', 'qualifying'] as const;
const LIVE_STATUSES = ['active', 'paused'] as const;

/** `scope`, limited to the requirement statuses intake still owns. */
const SCOPE_INTAKE: Rule = { kind: 'scope_while', statuses: INTAKE_STATUSES };
/** `advisor_owner`, limited to the statuses the advisor owns. */
const OWNER_LIVE: Rule = { kind: 'advisor_owner_while', statuses: LIVE_STATUSES };

/** Attaches the document's parenthetical to a shared rule constant. */
const note = (rule: Rule, text: string): Rule => ({ ...rule, note: text });

// ---------------------------------------------------------------------------
// Matrix
// ---------------------------------------------------------------------------

export interface MatrixRow {
  /** The row label from stage-2.md §2.1, as written. */
  label: string;
  /**
   * `read` actions survive `assignment_status = 'blocked'`; `write` actions do
   * not. Being allocated a code or assigned as executor counts as new work, so
   * both are `write`.
   */
  mode: 'read' | 'write';
  /** True for the document's "system only" rows. */
  system?: true;
  cells: Record<Column, Rule>;
}

type Cells9 = readonly [Rule, Rule, Rule, Rule, Rule, Rule, Rule, Rule, Rule];

function row(label: string, mode: MatrixRow['mode'], cells: Cells9, opts: { system?: true } = {}): MatrixRow {
  const out = {} as Record<Column, Rule>;
  COLUMNS.forEach((c, i) => {
    out[c] = cells[i];
  });
  return { label, mode, cells: out, ...(opts.system ? { system: true as const } : {}) };
}

/** Every cell is `SYSTEM`: the row has no human principal at all. */
function systemRow(label: string): MatrixRow {
  return row(label, 'write', [SYSTEM, SYSTEM, SYSTEM, SYSTEM, SYSTEM, SYSTEM, SYSTEM, SYSTEM, SYSTEM], {
    system: true,
  });
}

// The rows below are column-aligned on purpose: they are the §2.1 table read
// left to right. Keep them aligned; do not let a formatter reflow them.
//                   intake_agent      advisor            subcity_admin    city_admin      super_admin  customer           property_side  executor  city_finance
const MATRIX = {
  // ── Customer ──────────────────────────────────────────────────────────────
  'customer.read':
    row('customer.read (360)', 'read',
      [SCOPE,            note(OWNER, 'customers with a requirement they currently own'), SCOPE, SCOPE, YES, note(SELF, 'own (limited): the 360 read model redacts staff-only fields'), NO, NO, NO]),
  'customer.create':
    row('customer.create / find', 'write',
      [SCOPE,            note(YES, 'for a requirement they own; the new requirement becomes theirs'), NO, NO, YES, RPC_ONLY, NO, NO, NO]),
  'customer.find':
    row('customer.create / find', 'read',
      [SCOPE,            note(YES, 'for a requirement they own'), NO, NO, YES, RPC_ONLY, NO, NO, NO]),
  'customer.update':
    row('customer.update (name, contacts, prefs)', 'write',
      [SCOPE,            note(OWNER, 'own customers'), NO, NO, YES, note(SELF, 'own profile only'), NO, NO, NO]),
  'customer.set_status':
    row('customer.set_status', 'write',
      [NO,               NO,                NO,              SCOPE,          YES,         NO,                NO,            NO,       NO]),
  'customer.merge':
    row('customer.merge', 'write',
      [NO,               NO,                NO,              SCOPE,          YES,         NO,                NO,            NO,       NO]),

  // ── Inquiry ───────────────────────────────────────────────────────────────
  'inquiry.handle':
    row('inquiry.handle (link / unreachable / spam)', 'write',
      [SCOPE,            NO,                NO,              NO,             YES,         NO,                NO,            NO,       NO]),

  // ── Requirement ───────────────────────────────────────────────────────────
  'requirement.create':
    row('requirement.create', 'write',
      [SCOPE,            note(YES, 'own customer; becomes theirs'), NO, NO, YES, RPC_ONLY, NO, NO, NO]),
  'requirement.update_criteria':
    row('requirement.update_criteria', 'write',
      [SCOPE_INTAKE,     OWNER_LIVE,        NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'requirement.qualify':
    row('requirement.qualify / activate', 'write',
      [SCOPE,            NO,                NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'requirement.activate':
    row('requirement.qualify / activate', 'write',
      [SCOPE,            NO,                NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'requirement.assign':
    row('requirement.assign (initial)', 'write',
      [SCOPE,            NO,                NO,              NO,             YES,         SYSTEM,            NO,            NO,       NO]),
  'requirement.reassign':
    row('requirement.reassign', 'write',
      [note(INTAKE_REASSIGN, 'only if current advisor blocked/revoked'), note(NO, 'no self-reassign'), note(SUBCITY_ADVISORS, 'advisors of own sub-city'), SCOPE, YES, NO, NO, NO, NO]),
  'requirement.pause':
    row('requirement.pause / resume', 'write',
      [NO,               OWNER,             NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'requirement.resume':
    row('requirement.pause / resume', 'write',
      [NO,               OWNER,             NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'requirement.cancel':
    row('requirement.cancel', 'write',
      [SCOPE_INTAKE,     OWNER,             SCOPE,           SCOPE,          YES,         note(SELF, 'own, close reason customer_cancelled'), NO, NO, NO]),
  'requirement.fulfill': systemRow('requirement.fulfill (system only — deal verified)'),
  'requirement.expire': systemRow('requirement.expire (system only — cron)'),
  'requirement.merge':
    row('requirement.merge / move_listing', 'write',
      [SCOPE_INTAKE,     note(OWNER, 'owner of both sides'), NO, NO, YES, NO, NO, NO, NO]),
  'requirement.move_listing':
    row('requirement.merge / move_listing', 'write',
      [SCOPE_INTAKE,     note(OWNER, 'owner of both sides'), NO, NO, YES, NO, NO, NO, NO]),

  // ── Shortlist, activities, follow-ups ─────────────────────────────────────
  'shortlist.write':
    row('shortlist.write', 'write',
      [SCOPE_INTAKE,     OWNER,             NO,              NO,             YES,         note(SELF, 'mark interest/reject on own'), NO, NO, NO]),
  'activity.log':
    row('activity.log', 'write',
      [SCOPE,            OWNER,             NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'follow_up.schedule':
    row('follow_up.schedule', 'write',
      [SCOPE,            OWNER,             NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'follow_up.complete':
    row('follow_up.complete', 'write',
      [ASSIGNEE,         ASSIGNEE,          NO,              NO,             YES,         NO,                NO,            NO,       NO]),

  // ── Showings (main matrix + the Phase 2.6 update table) ───────────────────
  'showing.book':
    row('showing.book', 'write',
      [SCOPE,            OWNER,             NO,              NO,             YES,         note(NO, 'D2: direct-tier self-booking removed'), NO, NO, NO]),
  'showing.assign_executor':
    row('showing.assign_executor (before start)', 'write',
      [SCOPE,            OWNER,             SCOPE,           SCOPE,          YES,         NO,                NO,            NO,       NO]),
  'showing.be_executor':
    row('be assigned as executor (eligibility)', 'write',
      [NO,               note(COVER, 'own requirement, or cover advisor in the listing’s city'), note(SCOPE, 'listing’s sub-city'), note(SCOPE, 'listing’s city'), NO, NO, note(PB_LISTING, 'premium broker executes from partner-app'), NO, NO]),
  'showing.reschedule':
    row('showing.reschedule', 'write',
      [SCOPE,            OWNER,             NO,              NO,             YES,         NO,                NO,            note(EXEC, 'any role'), NO]),
  'showing.cancel':
    row('showing.cancel', 'write',
      [SCOPE,            OWNER,             SCOPE,           SCOPE,          YES,         SELF_BEFORE_START, NO,            note(EXEC, 'cancel reason owner_cancelled only — enforced in domain/showings.ts'), NO]),
  'showing.start':
    row('showing.start / verify_otp / complete / no_show / outcome', 'write',
      [NO,               note(EXEC, 'when executor'), note(EXEC, 'when executor'), note(EXEC, 'when executor'), note(NEVER, 'D6: no implicit execution; cancel/reassign only'), NO, PB_EXEC, EXEC, NO]),
  'showing.verify_otp':
    row('showing.start / verify_otp / complete / no_show / outcome', 'write',
      [NO,               EXEC,              EXEC,            EXEC,           NEVER,       NO,                PB_EXEC,       EXEC,     NO]),
  'showing.complete':
    row('showing.start / verify_otp / complete / no_show / outcome', 'write',
      [NO,               EXEC,              EXEC,            EXEC,           NEVER,       NO,                PB_EXEC,       EXEC,     NO]),
  'showing.no_show':
    row('showing.start / verify_otp / complete / no_show / outcome', 'write',
      [NO,               EXEC,              EXEC,            EXEC,           NEVER,       NO,                PB_EXEC,       EXEC,     NO]),
  'showing.outcome':
    row('showing.start / verify_otp / complete / no_show / outcome', 'write',
      [NO,               EXEC,              EXEC,            EXEC,           NEVER,       NO,                PB_EXEC,       EXEC,     NO]),
  'calendar.manage_own':
    row('calendar.manage_own', 'write',
      [NO,               OWN_CAL,           OWN_CAL,         OWN_CAL,        NO,          NO,                note(BROKER_CAL, 'broker, partner-app'), NO, NO]),
  'showing.flag_bypass':
    row('showing.flag_bypass', 'write',
      [NO,               NO,                SCOPE,           SCOPE,          YES,         NO,                NO,            NO,       NO]),

  // ── Offers ────────────────────────────────────────────────────────────────
  'offer.draft':
    row('offer.draft', 'write',
      [NO,               OWNER,             NO,              NO,             NO,          NO,                NO,            NO,       NO]),
  // P3.3 — offers for a phone-only customer. Approved 2026-10-21: the current advisor, an intake
  // agent or City Admin in the requirement's city, and super_admin may trigger the phone OTP and
  // draft for the guest. Standard brokers (and every other role) are refused. SQL
  // `_guest_offer_authority` enforces the same set.
  'offer.guest_verify':
    row('offer.guest_verify / guest_draft / guest_cancel (phone-only customer)', 'write',
      [SCOPE,            OWNER,             NO,              SCOPE,          YES,         NO,                NO,            NO,       NO]),
  'offer.guest_draft':
    row('offer.guest_verify / guest_draft / guest_cancel (phone-only customer)', 'write',
      [SCOPE,            OWNER,             NO,              SCOPE,          YES,         NO,                NO,            NO,       NO]),
  // P5.3 — cancel an unconfirmed guest draft: same people as drafting it.
  'offer.guest_cancel':
    row('offer.guest_verify / guest_draft / guest_cancel (phone-only customer)', 'write',
      [SCOPE,            OWNER,             NO,              SCOPE,          YES,         NO,                NO,            NO,       NO]),
  'offer.confirm_draft':
    row('offer.confirm_draft', 'write',
      [NO,               NO,                NO,              NO,             NO,          SELF,              NO,            NO,       NO]),
  'offer.submit':
    row('offer.submit', 'write',
      [NO,               note(OWNER, 'on behalf, recorded verbal consent'), NO, NO, NO, SELF, NO, NO, NO]),
  'offer.customer_side_respond':
    row('offer.customer_side_respond (counter/accept/reject/withdraw)', 'write',
      [NO,               note(OWNER, 'on behalf, recorded verbal consent'), NO, NO, NO, SELF, NO, NO, NO]),
  'offer.property_side_respond':
    row('offer.property_side_respond', 'write',
      [note(SCOPE, 'on behalf, recorded consent call'), note(NEVER, 'D4: conflict of interest'), note(SCOPE, 'on behalf'), NO, note(YES, 'on behalf'), NO, PROP, NO, NO]),
  'offer.report_fall_through':
    row('offer.report_fall_through', 'write',
      [NO,               OWNER,             SCOPE,           NO,             YES,         SELF,              PROP,          NO,       NO]),
  'offer.outreach_log':
    row('offer.outreach_log / nudge', 'write',
      [NO,               OWNER,             NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'offer.nudge':
    row('offer.outreach_log / nudge', 'write',
      [NO,               OWNER,             NO,              NO,             YES,         NO,                NO,            NO,       NO]),
  'offer.ghost_call':
    row('offer.ghost_call / resolve_off_platform', 'write',
      [SCOPE,            note(OWNER, 'customer-side ghosts'), NO, NO, YES, NO, NO, NO, NO]),
  'offer.resolve_off_platform':
    row('offer.ghost_call / resolve_off_platform', 'write',
      [SCOPE,            note(OWNER, 'customer-side ghosts'), NO, NO, YES, NO, NO, NO, NO]),

  // ── Listing availability and reservations ─────────────────────────────────
  'lister_task.resolve':
    row('lister_task.resolve', 'write',
      [SCOPE,            note(OWNER, 'own requirement’s tasks'), NO, NO, YES, NO, NO, NO, NO]),
  'reservation.extend':
    row('reservation.extend', 'write',
      [SCOPE,            NO,                SCOPE,           note(SCOPE, 'City Admin added 2026-10-20: the code always allowed it'), YES,         NO,                NO,            NO,       NO]),
  'reservation_conflict.resolve':
    row('reservation_conflict.resolve', 'write',
      [NO,               NO,                SCOPE,           SCOPE,          YES,         NO,                NO,            NO,       NO]),

  // ── Agreements (D10) ──────────────────────────────────────────────────────
  'agreement.create':
    row('agreement.create / fill / tenant_signed (D10) — create step', 'write',
      [NO,               note(CAPTURER, 'owner of the offer’s requirement, or executor of the completed showing'), CAPTURER, CAPTURER, NEVER, NO, PB_CAPTURER, note(CAPTURER, 'executor of the completed showing'), NO]),
  // The grouped row `agreement.create / fill / tenant_signed` is split by step,
  // per D10 rule 3 and `_require_agreement_capturer` — see precision 1 above.
  // "fill" is the `draft → filled` move inside `save_agreement_draft`, which is
  // authorized as `agreement.create` on the first write and `agreement.edit`
  // after that; it is not a step of its own.
  'agreement.tenant_signed':
    row('agreement.create / fill / tenant_signed (D10) — tenant_signed step', 'write',
      [NO,               FILLED,            FILLED,          FILLED,         NEVER,       NO,                FILLED,        NO,       NO]),
  'agreement.edit':
    row('agreement.edit (after create)', 'write',
      [NO,               FILLED,            FILLED,          FILLED,         NEVER,       NO,                FILLED,        NO,       NO]),
  'agreement.owner_signed':
    row('agreement.owner_signed / photo + bind code', 'write',
      [NO,               FILLED,            FILLED_OR_CLOSER, FILLED_OR_CLOSER, NEVER,    NO,                FILLED_OR_CLOSER, NO,     NO]),
  'agreement.photo':
    row('agreement.owner_signed / photo + bind code', 'write',
      [NO,               FILLED,            FILLED_OR_CLOSER, FILLED_OR_CLOSER, NEVER,    NO,                FILLED_OR_CLOSER, NO,     NO]),
  'agreement_code.hold':
    row('agreement_code.hold (custody; be allocated)', 'write',
      [NO,               YES,               YES,             YES,            NO,          NO,                PB,            NO,       NO]),
  'agreement_code.issue':
    row('agreement_code.issue / allocate / void', 'write',
      [NO,               NO,                NO,              note(SCOPE, 'own city'), YES, NO,               NO,            NO,       NO]),
  'agreement_code.allocate':
    row('agreement_code.issue / allocate / void', 'write',
      [NO,               NO,                NO,              note(SCOPE, 'own city'), YES, NO,               NO,            NO,       NO]),
  'agreement_code.void':
    row('agreement_code.issue / allocate / void', 'write',
      [NO,               NO,                NO,              note(SCOPE, 'own city'), YES, NO,               NO,            NO,       NO]),

  // ── Deals and finance ─────────────────────────────────────────────────────
  'deal.close':
    row('deal.close (confirms the bound code)', 'write',
      [NO,               note(NEVER, 'D10, D4: never the advisor'), CLOSER, CLOSER, note(YES, 'support'), NO, PB_CLOSER, NO, NO]),
  // P3.1. The SQL (`resubmit_broker_deal`, `abandon_deal`) is the authority: it also admits the
  // staff member who closed the deal (`executed_by_id`, the person finance's notice went to),
  // which the matrix cannot express as a role cell, and a City Admin only of the listing's city.
  'deal.resubmit':
    row('deal.resubmit (after finance asks for a correction)', 'write',
      [NO,               NO,                CLOSER,          CLOSER,         note(YES, 'support'), NO, PB_CLOSER, NO, NO]),
  'deal.abandon':
    row('deal.abandon (a deal awaiting correction)', 'write',
      [NO,               NO,                CLOSER,          note(SCOPE, 'own city, or as closer'), note(YES, 'support'), NO, PB_CLOSER, NO, NO]),
  'deal.verify':
    row('deal.verify / reject / finance', 'write',
      [NO,               NO,                NO,              NO,             note(YES, 'manual override'), NO, NO,         NO,       note(YES, 'not city-scoped in §2.1; finance.ts keeps its own per-deal city check')]),
  'deal.reject':
    row('deal.verify / reject / finance', 'write',
      [NO,               NO,                NO,              NO,             note(YES, 'manual override'), NO, NO,         NO,       YES]),
  'deal.finance':
    row('deal.verify / reject / finance', 'write',
      [NO,               NO,                NO,              NO,             note(YES, 'manual override'), NO, NO,         NO,       YES]),

  // ── Admin-module actions (Oct-19 plan P2.3 step 2) ────────────────────────
  // These transcribe, cell for cell, the role checks the pre-matrix modules did inline
  // (finance.ts, payouts.ts, users.ts): no grant here is wider than what the code allowed
  // before, which is the point — the rule moves, the behaviour does not. Per-row data scoping
  // (a City Finance user sees only their city's deals) stays in the queries; these rows decide
  // only which ROLE may attempt the action. Documented in permission-matrix.md §2.7.
  'finance.verify':
    row('finance.verify / reject', 'write',
      [NO, NO, NO, NO, NO, NO, NO, NO, YES]),
  'finance.reject':
    row('finance.verify / reject', 'write',
      [NO, NO, NO, NO, NO, NO, NO, NO, YES]),
  'finance.settle':
    row('finance.settle (submit / confirm commission payment)', 'write',
      [NO, NO, NO, NO, NO, NO, NO, NO, YES]),
  'finance.adjust':
    row('finance.adjust (request adjustment / reversal)', 'write',
      [NO, NO, NO, NO, NO, NO, NO, NO, YES]),
  'payout.approve':
    row('payout.approve', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, YES]),
  'payout.settle':
    row('payout.settle / reject', 'write',
      [NO, NO, NO, NO, NO, NO, NO, NO, YES]),
  'payout.reject':
    row('payout.settle / reject', 'write',
      [NO, NO, NO, NO, NO, NO, NO, NO, YES]),
  'variance.approve':
    row('variance.approve', 'write',
      [NO, NO, NO, YES, YES, NO, NO, NO, NO]),
  'deal.manual_override':
    row('deal.manual_override / adjustment.decide', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, NO]),
  'adjustment.decide':
    row('deal.manual_override / adjustment.decide', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, NO]),
  'user.manage':
    row('user.manage (provision / role / block / edit)', 'write',
      [NO, NO, note(YES, 'who they may manage is a precondition in users.ts'), YES, YES, NO, NO, NO, NO]),

  // ── Admin modules, batch 2 (P2.3 step 2): transcribed from the inline checks ─
  // Same rule as the first batch: no grant is wider or narrower than the code it replaces.
  // Jurisdiction (a SubCity Admin's own sub-city, a City Admin's own city) stays a data
  // precondition in the module unless the cell says `scope`. Documented in §2.7.
  'boost.configure':
    row('boost.configure (packages, bank accounts)', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, NO]),
  'boost.review':
    row('boost.review (approve / reject)', 'write',
      [NO, NO, YES, YES, YES, NO, NO, NO, NO]),
  'broker_application.review':
    row('broker_application.review (approve / reject)', 'write',
      [NO, NO, YES, YES, YES, NO, NO, NO, NO]),
  'broker.manage':
    row('broker.manage (create / status / delete / compliance)', 'write',
      [NO, NO, YES, YES, YES, NO, NO, NO, NO]),
  'broker.set_tier':
    row('broker.set_tier', 'write',
      [NO, NO, NO, YES, YES, NO, NO, NO, NO]),
  'commission_rule.manage':
    row('commission_rule.manage (create / decide proposals)', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, NO]),
  'commission_rule.propose':
    row('commission_rule.propose', 'write',
      [NO, NO, NO, YES, NO, NO, NO, NO, NO]),
  'payment_account.manage':
    row('payment_account.manage', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, NO]),
  'geography.manage_city':
    row('geography.manage_city', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, NO]),
  'geography.manage_subcity':
    row('geography.manage_subcity', 'write',
      [NO, NO, NO, note(SCOPE, 'own city'), YES, NO, NO, NO, NO]),
  'dispute.resolve':
    row('dispute.resolve', 'write',
      [NO, NO, YES, YES, YES, NO, NO, NO, NO]),
  // P4.7. Raising is decided in SQL (`raise_dispute`): super admin anywhere, City Admin and City
  // Finance in their own city, and the payee of the payout (or the closer of the deal), who raises
  // it from the app. The matrix says who could ever do it; the per-object check is the function's.
  'dispute.raise':
    row('dispute.raise (deal / payout)', 'write',
      [NO, NO, NO, note(SCOPE, 'own city'), YES, NO, RPC_ONLY, NO, note(SCOPE, 'own city')]),
  'listing_report.review':
    row('listing_report.review', 'write',
      [NO, NO, YES, YES, YES, NO, NO, NO, NO]),
  'system_config.edit':
    row('system_config.edit', 'write',
      [NO, NO, NO, YES, YES, NO, NO, NO, NO]),
  'system_config.edit_financial':
    row('system_config.edit_financial', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, NO]),
  'listing.create':
    row('listing.create', 'write',
      [NO, NO, YES, YES, YES, NO, note(PROP_LISTER, 'a broker creating their own'), NO, NO]),
  'listing.edit':
    row('listing.edit (update / publish / renew / delete)', 'write',
      [NO, NO, NO, YES, YES, NO, note(PROP_LISTER, 'own listing'), NO, NO]),
  'listing.review':
    row('listing.review (approve / reject / boost / unboost)', 'write',
      [NO, NO, YES, YES, YES, NO, NO, NO, NO]),
  'listing.close':
    row('listing.close (close / reopen)', 'write',
      [NO, NO, YES, YES, YES, NO, note(PROP_LISTER, 'own listing'), NO, NO]),
  'listing.media':
    row('listing.media (media, ownership documents)', 'write',
      [NO, NO, YES, YES, YES, NO, note(PROP_LISTER, 'own listing'), NO, NO]),
  'listing.configure':
    row('listing.configure (map visibility)', 'write',
      [NO, NO, NO, YES, YES, NO, NO, NO, NO]),
  'listing.reclassify':
    row('listing.reclassify', 'write',
      [NO, NO, NO, NO, YES, NO, NO, NO, NO]),
  'verification.review':
    row('verification.review (ownership / identity)', 'write',
      [NO, NO, YES, YES, YES, NO, NO, NO, NO]),
  'verification.upload_identity':
    row('verification.upload_identity', 'write',
      [NO, NO, YES, YES, YES, note(SELF, 'own profile'), NO, NO, NO]),
  'subcity_profile.manage':
    row('subcity_profile.manage', 'write',
      [NO, NO, NO, YES, YES, note(SELF, 'own profile'), NO, NO, NO]),

  'lease.renew':
    row('lease.renew', 'write',
      [NO, NO, note(CLOSER, 'when the listing\'s designated closer'), YES, YES, NO, note(PROP, 'owner or broker of the listing'), NO, NO]),
  'document.upload':
    row('document.upload', 'write',
      [NO, NO, YES, YES, YES, NO, note(PROP, 'own listing'), NO, NO]),
  // ── Owner self-serve (P5.2): `public/owner-*.ts` ───────────────────────────
  // The owner is the property side of their own listing. No staff column grants any of these:
  // staff reach a listing through `listing.*`, and these actions are the owner's own surface
  // (the code they replace compared `owner_id` / `local_broker_id` to the session user and
  // nothing else). The responder passed in `ResourceScope` is the listing's owner or its
  // assigned broker, whichever the actor is (`listingResponderFor`), so a stranger never matches.
  'owner_listing.create':
    row('owner_listing.create', 'write',
      [NO, NO, NO, NO, NO, NO, note(OWNER_CAP, 'a tenant with the owner flag'), NO, NO]),
  'owner_listing.edit':
    row('owner_listing.edit (update / submit / renew / boost request / delete)', 'write',
      [NO, NO, NO, NO, NO, NO, note(PROP, 'own listing'), NO, NO]),
  'owner_listing.media':
    row('owner_listing.media', 'write',
      [NO, NO, NO, NO, NO, NO, note(PROP, 'own listing'), NO, NO]),
  'owner_listing.verify':
    row('owner_listing.verify (ownership documents)', 'write',
      [NO, NO, NO, NO, NO, NO, note(PROP, 'own listing'), NO, NO]),
  'owner_listing.read':
    row('owner_listing.read (own listing, media, boost and verification status)', 'read',
      [NO, NO, NO, NO, NO, NO, note(PROP, 'own listing'), NO, NO]),
  'commission.escalate':
    row('commission.escalate', 'write',
      [NO, NO, NO, NO, NO, note(SELF, 'own commission (the payee)'), NO, NO, NO]),

  // P6.2: the three root-level reads that authorized by a bare role string.
  // `report.read`: the platform reports. City Admin is narrowed to their city by the module's
  // `resolveScope`, so the cell says `scope`; callers use `authorizeCould` and keep that narrowing.
  'report.read':
    row('report.read (platform reports)', 'read',
      [NO, NO, NO, note(SCOPE, 'own city'), YES, NO, NO, NO, NO]),
  'broker_integrity.read':
    row('broker_integrity.read (variance / mismatch / dispute rates)', 'read',
      [NO, NO, NO, YES, YES, NO, NO, NO, YES]),
  // Resolves an old CRM link to the requirement or inquiry it became. Any portal staff role may ask;
  // the destination page applies its own scope check, so this returns a path, never a row.
  'legacy.resolve':
    row('legacy.resolve (old CRM link to its destination)', 'read',
      [YES, YES, YES, YES, YES, NO, NO, NO, YES]),

  // ── Oversight reads ───────────────────────────────────────────────────────
  'requirement.read':
    row('requirements read (oversight)', 'read',
      [SCOPE,            OWNER,             SCOPE,           SCOPE,          YES,         SELF,              note(PROP, 'own listing'), note(EXEC, 'own showings'), note(DEAL_LINKED, 'deal-linked only')]),
  'offer.read':
    row('offers read (oversight)', 'read',
      [SCOPE,            OWNER,             SCOPE,           SCOPE,          YES,         SELF,              note(PROP, 'own listing'), note(EXEC, 'own showings'), note(DEAL_LINKED, 'deal-linked only')]),
  'showing.read':
    row('showings read (oversight)', 'read',
      [SCOPE,            OWNER,             SCOPE,           SCOPE,          YES,         SELF,              note(PROP, 'own listing'), note(EXEC, 'own showings'), note(DEAL_LINKED, 'deal-linked only')]),
} satisfies Record<string, MatrixRow>;

export type Action = keyof typeof MATRIX;

/** The authoritative matrix, exported as data so the suite can iterate it. */
export const PERMISSION_MATRIX: Record<Action, MatrixRow> = MATRIX;

export const ACTIONS = Object.keys(MATRIX) as Action[];

// ---------------------------------------------------------------------------
// Predicates
// ---------------------------------------------------------------------------

const has = (list: readonly string[] | undefined, id: string | null | undefined): boolean =>
  Boolean(id) && (list ?? []).includes(id as string);

const SHOWING_BEFORE_START: readonly ShowingStatusValue[] = ['requested', 'confirmed'];

function inCityScope(actor: Actor, r: ResourceScope): boolean {
  return has(actor.cityIds, r.cityId);
}

function inSubCityScope(actor: Actor, r: ResourceScope): boolean {
  return has(actor.subCityIds, r.subCityId);
}

/**
 * "scope" for the acting role, per the §2.1 note: intake by its city
 * assignments, `subcity_admin` by sub-city, `city_admin` (and `city_finance`) by
 * city, advisor by `current_advisor_id`. Fail-closed on a missing id.
 */
function inRoleScope(actor: Actor, r: ResourceScope): boolean {
  switch (actor.role) {
    case 'super_admin':
      return true;
    case 'subcity_admin':
      return inSubCityScope(actor, r);
    case 'intake_agent':
    case 'city_admin':
    case 'city_finance':
      return inCityScope(actor, r);
    case 'advisor':
      return isCurrentAdvisor(actor, r);
    default:
      return false;
  }
}

function isCurrentAdvisor(actor: Actor, r: ResourceScope): boolean {
  if (r.currentAdvisorId && r.currentAdvisorId === actor.id) return true;
  return has(r.currentAdvisorIds ?? undefined, actor.id);
}

function isCustomerSelf(actor: Actor, r: ResourceScope): boolean {
  return Boolean(r.customerProfileId) && r.customerProfileId === actor.id;
}

/** Roles `ensureListingActor` admits: the people who manage listings from the portal. */
const LISTER_ROLES: readonly ActorRole[] = ['super_admin', 'city_admin', 'subcity_admin', 'local_broker'];

function isPropertySide(actor: Actor, r: ResourceScope): boolean {
  return Boolean(r.listingResponderId) && r.listingResponderId === actor.id;
}

function isPremiumBroker(actor: Actor): boolean {
  return actor.role === 'local_broker' && actor.isPremiumBroker === true;
}

/** Execution comes from the assignment; the role only decides eligibility (D6). */
function isExecutor(actor: Actor, r: ResourceScope): boolean {
  return (
    Boolean(r.executorId) && r.executorId === actor.id && EXECUTING_ROLES.includes(actor.role)
  );
}

function isFilledBy(actor: Actor, r: ResourceScope): boolean {
  return Boolean(r.filledById) && r.filledById === actor.id;
}

function isDesignatedCloser(actor: Actor, r: ResourceScope): boolean {
  return Boolean(r.designatedCloserId) && r.designatedCloserId === actor.id;
}

/**
 * Roles `_agreement_capturers` excludes outright ("Never includes `super_admin`
 * or intake agents", D10 rule 1). The list is loaded from that function, so this
 * is belt and braces — mirrored here so a caller that hands in a hand-built list
 * cannot widen capture authority past the SQL's own rule.
 */
const NON_CAPTURER_ROLES: readonly ActorRole[] = ['super_admin', 'intake_agent'];

function isCapturer(actor: Actor, r: ResourceScope): boolean {
  if (NON_CAPTURER_ROLES.includes(actor.role)) return false;
  return has(r.capturerIds ?? undefined, actor.id);
}

function statusIn(
  status: RequirementStatusValue | null | undefined,
  statuses: readonly RequirementStatusValue[] | undefined,
): boolean {
  return Boolean(status) && (statuses ?? []).includes(status as RequirementStatusValue);
}

function evaluate(rule: Rule, actor: Actor, r: ResourceScope): boolean {
  switch (rule.kind) {
    case 'deny':
    case 'veto':
    case 'system':
    case 'rpc_only':
      return false;
    case 'always':
      return true;
    case 'scope':
      return inRoleScope(actor, r);
    case 'scope_while':
      return inRoleScope(actor, r) && statusIn(r.requirementStatus, rule.statuses);
    case 'advisor_owner':
      return isCurrentAdvisor(actor, r);
    case 'advisor_owner_while':
      return isCurrentAdvisor(actor, r) && statusIn(r.requirementStatus, rule.statuses);
    case 'advisor_owner_or_cover':
      return isCurrentAdvisor(actor, r) || (actor.role === 'advisor' && inCityScope(actor, r));
    case 'scope_if_advisor_inactive':
      return (
        inRoleScope(actor, r) &&
        Boolean(r.currentAdvisorStatus) &&
        r.currentAdvisorStatus !== 'active'
      );
    case 'subcity_advisors':
      return has(actor.subCityIds, r.currentAdvisorSubCityId);
    case 'customer_self':
      return isCustomerSelf(actor, r);
    case 'customer_self_before_start':
      return (
        isCustomerSelf(actor, r) &&
        Boolean(r.showingStatus) &&
        SHOWING_BEFORE_START.includes(r.showingStatus as ShowingStatusValue)
      );
    case 'property_side':
      return isPropertySide(actor, r);
    case 'property_side_lister':
      return LISTER_ROLES.includes(actor.role) && isPropertySide(actor, r);
    case 'executor':
      return isExecutor(actor, r);
    case 'assignee':
      return Boolean(r.assigneeId) && r.assigneeId === actor.id;
    case 'filled_by':
      return isFilledBy(actor, r);
    case 'filled_by_or_closer':
      return isFilledBy(actor, r) || isDesignatedCloser(actor, r);
    case 'capturer':
      return isCapturer(actor, r);
    case 'designated_closer':
      return isDesignatedCloser(actor, r);
    case 'premium_broker':
      return isPremiumBroker(actor);
    case 'premium_broker_listing':
      return isPremiumBroker(actor) && isPropertySide(actor, r);
    case 'premium_broker_executor':
      return isPremiumBroker(actor) && isExecutor(actor, r);
    case 'premium_broker_capturer':
      return isPremiumBroker(actor) && isCapturer(actor, r);
    case 'premium_broker_closer':
      return isPremiumBroker(actor) && isDesignatedCloser(actor, r);
    case 'deal_linked':
      return r.dealLinked === true;
    case 'owner_capability':
      return actor.isOwner === true;
    case 'own_calendar':
      return (r.calendarOwnerId ?? actor.id) === actor.id;
    case 'broker_own_calendar':
      return actor.role === 'local_broker' && (r.calendarOwnerId ?? actor.id) === actor.id;
  }
}

// ---------------------------------------------------------------------------
// Decision
// ---------------------------------------------------------------------------

/** Which role column, if any, this actor speaks through. */
export function roleColumnFor(role: ActorRole): (typeof ROLE_COLUMNS)[number] | null {
  for (const column of ROLE_COLUMNS) {
    if (ROLES_BY_COLUMN[column].includes(role)) return column;
  }
  return null;
}

/**
 * The single authorization decision. True when any applicable cell grants, and
 * never when the actor's own role column holds a `VETO`.
 */
export function can(actor: Actor, action: Action, resource: ResourceScope = {}): boolean {
  const def = PERMISSION_MATRIX[action];
  if (!def) return false;

  // `revoked` is a hard block; `blocked` keeps reads and loses every write.
  if (actor.assignmentStatus === 'revoked') return false;
  if (actor.assignmentStatus === 'blocked' && def.mode === 'write') return false;

  const roleColumn = roleColumnFor(actor.role);

  // A prohibition outranks every other column the actor might also match.
  if (roleColumn && def.cells[roleColumn].kind === 'veto') return false;

  if (roleColumn && evaluate(def.cells[roleColumn], actor, resource)) return true;

  // Relational columns apply to whoever stands in the relationship; each rule
  // re-tests it, so no role gate is needed (or wanted — an advisor who is the
  // assigned executor must get the executor column).
  for (const column of RELATIONAL_COLUMNS) {
    if (evaluate(def.cells[column], actor, resource)) return true;
  }

  return false;
}

/**
 * Could this actor's **role** ever perform `action`, on some resource?
 *
 * The resource-free pre-flight a Server Action needs, added by Phase 2.2 and
 * recorded in `runbook.md` §Phase 2.2. It answers a different question from
 * `can()` and must never be mistaken for it:
 *
 * - `can(actor, action, resource)` — "may this actor do this to **this row**".
 *   The authoritative decision. Taken inside the write transaction, on facts
 *   loaded there.
 * - `couldAct(actor, action)` — "is this action in this role's repertoire at
 *   all". True whenever the actor's own role column holds anything other than a
 *   prohibition (`–`, **never**, system-only, RPC-only), or a relational column
 *   could apply to them. It deliberately ignores scope, ownership and status.
 *
 * It exists because a thin action wrapper does not yet know the resource — the
 * domain function loads it, often several rows of it (a customer has no city of
 * its own; its requirements do). Without this the wrapper's only options were to
 * duplicate that load or to call `can()` with an empty `ResourceScope`, which is
 * fail-closed and would deny every scoped role before the real check ran.
 *
 * **A `couldAct` pass is never an authorization.** It filters out "this role has
 * no such power" early and with the right error shape; the grant still has to
 * come from `can()`/`assertCan()` against the real row.
 */
export function couldAct(actor: Actor, action: Action): boolean {
  const def = PERMISSION_MATRIX[action];
  if (!def) return false;

  if (actor.assignmentStatus === 'revoked') return false;
  if (actor.assignmentStatus === 'blocked' && def.mode === 'write') return false;

  const PROHIBITIONS: readonly RuleKind[] = ['deny', 'veto', 'system', 'rpc_only'];
  const roleColumn = roleColumnFor(actor.role);

  // A `VETO` on the actor's own column outranks everything, relational columns
  // included — the same rule `can()` applies.
  if (roleColumn && def.cells[roleColumn].kind === 'veto') return false;
  if (roleColumn && !PROHIBITIONS.includes(def.cells[roleColumn].kind)) return true;

  // A relational column could apply to this actor only if its rule's own role
  // precondition can hold: the executor column wants an executing role, the
  // premium-broker rules want a premium broker, and `isCapturer` refuses
  // super_admin and intake outright.
  return RELATIONAL_COLUMNS.some((column) => {
    const rule = def.cells[column];
    if (PROHIBITIONS.includes(rule.kind)) return false;
    switch (rule.kind) {
      case 'executor':
        return EXECUTING_ROLES.includes(actor.role);
      case 'premium_broker':
      case 'premium_broker_listing':
      case 'premium_broker_executor':
      case 'premium_broker_capturer':
      case 'premium_broker_closer':
        return isPremiumBroker(actor);
      case 'capturer':
        return !NON_CAPTURER_ROLES.includes(actor.role);
      case 'broker_own_calendar':
        return actor.role === 'local_broker';
      case 'owner_capability':
        return actor.isOwner === true;
      default:
        // `customer_self`, `property_side`, `filled_by`, … are open to any role;
        // whether this actor actually stands in the relationship is `can()`'s
        // question, not this one's.
        return true;
    }
  });
}

/** The `AppError` a denial produces, for the `ServerActionResult` return path. */
export function forbidden(action: Action, detail?: string): AppError {
  const def = PERMISSION_MATRIX[action];
  const what = def ? def.label : action;
  return appError('FORBIDDEN', detail ?? `You are not allowed to ${what}.`);
}

/** Thrown by `assertCan`. Carries the `AppError` the action layer returns. */
export class PermissionDeniedError extends Error {
  readonly appError: AppError;
  readonly action: Action;

  constructor(action: Action, detail?: string) {
    const e = forbidden(action, detail);
    super(e.message);
    this.name = 'PermissionDeniedError';
    this.action = action;
    this.appError = e;
  }
}

export function isPermissionDenied(e: unknown): e is PermissionDeniedError {
  return e instanceof PermissionDeniedError;
}

/**
 * `can()` or throw. For domain functions already inside a `try`/`catch` that
 * maps to `ServerActionResult`; a thin action wrapper that has no such catch
 * should use `can()` + `forbidden()` instead.
 */
export function assertCan(actor: Actor, action: Action, resource: ResourceScope = {}, detail?: string): void {
  if (!can(actor, action, resource)) throw new PermissionDeniedError(action, detail);
}

/**
 * `couldAct` or throw, for an operation whose resource is a *set* the caller is
 * about to query rather than one row — a list, a search, a queue.
 *
 * Those have no single `ResourceScope`, so `assertCan(actor, action, {})` is the
 * wrong question: an empty scope is fail-closed and would deny every scoped role
 * before the query ran. The role capability is checked here and the scope is
 * applied *in the query*, as a filter, so an out-of-scope row is never returned
 * rather than being returned and then refused.
 */
export function assertCouldAct(actor: Actor, action: Action, detail?: string): void {
  if (!couldAct(actor, action)) throw new PermissionDeniedError(action, detail);
}
