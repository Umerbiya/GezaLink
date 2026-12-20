/**
 * The one server-side authorization source: the v2 permission matrix
 * (`docs/nov_30/spec/roles-and-permissions.md` §3, S1.6). Route rules
 * (`apps/portal/lib/route-rules.ts`) and the sidebar decide what a role is *shown*, never what it may *do*.
 *
 * Pure: no `'use server'`, no Prisma, no Next import. `can()` is a synchronous function over two plain
 * objects, so `permissions.test.ts` can walk the matrix row by column without a database, and the same
 * matrix can be evaluated inside a Prisma transaction without a second round trip. Loading the facts
 * (`ResourceScope`) is the caller's job; deciding is this file's job.
 *
 * ---------------------------------------------------------------------------
 * Roles, columns, relationships
 * ---------------------------------------------------------------------------
 * There are four roles (`admin`, `moderator`, `finance`, `user`). `profiles.role` and `profiles.status` hold the v2
 * values since the S2.3 migration, so there is no mapping; a value that is not exactly a v2 one is refused.
 *
 * "Seeker" and "lister" are not roles. They are the two relationships a `user` has to a listing or thread,
 * so the `user` role evaluates BOTH user columns and any grant wins. The staff roles own one column each.
 * User columns apply only to the role `user`: staff cannot list, chat or buy, whatever the cell says.
 *
 * Every cell is explicit. There is no "missing means deny", because a silently absent cell is how a
 * transcription slip becomes a hole; `permissions.test.ts` pins the shape and `permissions-doc-parity.test.ts`
 * pins the grants against `docs/architecture/permission-matrix.md`.
 *
 * ---------------------------------------------------------------------------
 * Rules that apply to every key
 * ---------------------------------------------------------------------------
 * - **Status.** `deleted` is denied everything. `suspended` keeps the read keys and loses every write key
 *   (spec §1: a suspended user can read their own data, and every write returns `account_suspended`).
 * - **Separation of duties.** On a write key a staff member is refused when the row is theirs: the
 *   resource's `ownerId` or `listingOwnerId` is the actor (spec §3: "a staff member can never act on content
 *   they own"; finance cannot confirm an order whose `user_id` is their own profile). `own` cells are exempt,
 *   because they are the grant that asks for ownership.
 * - **Fail-closed facts.** A rule that needs a fact (`listingOwnerId`, `ownerId`, `participantIds`,
 *   `hasOpenReport`, `targetRole`) denies when the caller did not load it.
 * - **A badge is never an input** (spec §3). Nothing here reads one.
 *
 * What this file does not decide: the lister prerequisites of spec §2 (phone verified, account type), which
 * need tables Stage 2 creates, and state preconditions that carry their own error code (`listing_not_pausable`,
 * `offer_expired`). Those stay in the module services, where the client copy maps index on them.
 */

import { parseRole, parseStatus, STAFF_ROLES, type V2Role, type V2Status } from '@Gezalink/core-sdk/roles';

import { appError, type AppError } from '../errors';

// ---------------------------------------------------------------------------
// Actor
// ---------------------------------------------------------------------------

export type ActorRole = V2Role;
export type ActorStatus = V2Status;

export interface Actor {
  /** `profiles.id`. */
  id: string;
  /** `profiles.role`. */
  role: ActorRole;
  /** `profiles.status`. */
  status: ActorStatus;
}

/**
 * Build an `Actor` from a profile row. A soft-deleted profile is `deleted` whatever its status says. A role or status
 * that is not exactly a v2 value (a stale or hand-built row) fails closed: the role becomes `user` with no staff power
 * and the status `deleted`, which refuses every key, so nothing is ever granted by a misread.
 */
export function actorFromProfile(profile: {
  id: string;
  role: string | null | undefined;
  status?: string | null;
  deleted_at?: Date | string | null;
}): Actor {
  const role = parseRole(profile.role);
  const status = profile.deleted_at ? 'deleted' : parseStatus(profile.status);
  return { id: profile.id, role: role ?? 'user', status: role && status ? status : 'deleted' };
}

// ---------------------------------------------------------------------------
// ResourceScope
// ---------------------------------------------------------------------------

/**
 * The facts about the target row that the matrix decides on. Loaded by the caller (usually in the same
 * transaction as the write) and never fetched here.
 */
export interface ResourceScope {
  /**
   * The profile the row belongs to: an order's `user_id`, a verification's subject, an invoice's buyer, the
   * user an `audit.read` is scoped to, or the user being suspended or promoted.
   */
  ownerId?: string | null;
  /** For a row that hangs off a listing (the listing itself, an offer, a viewing, a report, a thread): the listing's lister. */
  listingOwnerId?: string | null;
  /** For a thread, offer or viewing: every profile that takes part in it. */
  participantIds?: readonly string[] | null;
  /** `conversation.read_reported`: the thread has an open report. */
  hasOpenReport?: boolean | null;
  /** `user.suspend` / `user.reinstate`: the target's role, so a moderator cannot act on staff. */
  targetRole?: ActorRole | null;
}

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

/** Spec §3 column order. */
export const COLUMNS = ['user_seeker', 'user_lister', 'moderator', 'finance', 'admin'] as const;
export type Column = (typeof COLUMNS)[number];

/** Columns that apply to the role `user`, by relationship to the row. Both are evaluated; any grant wins. */
export const USER_COLUMNS = ['user_seeker', 'user_lister'] as const satisfies readonly Column[];
/** Columns that apply by staff role. */
export const STAFF_COLUMNS = ['moderator', 'finance', 'admin'] as const satisfies readonly Column[];

/** The columns a role evaluates. */
export function columnsFor(role: ActorRole): readonly Column[] {
  return role === 'user' ? USER_COLUMNS : [role];
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export type RuleKind =
  /** `✗`: no grant. */
  | 'deny'
  /** `✓`: unconditional for this principal (staff are still bound by separation of duties on writes). */
  | 'always'
  /** The actor is the row's `ownerId`, or takes part in it (`participantIds`). */
  | 'own'
  /** The actor is the lister of the listing the row hangs off (`listingOwnerId`). */
  | 'own_listing'
  /** The actor is NOT the listing's lister (seeker-side acts on someone else's listing). Needs `listingOwnerId`. */
  | 'not_lister'
  /** The thread has an open report (`hasOpenReport`). */
  | 'open_report'
  /** The target is not staff (`targetRole`), so a moderator cannot suspend an admin. */
  | 'non_staff_target';

export interface Rule {
  kind: RuleKind;
  /** The document's parenthetical for this cell, kept where it carries meaning. */
  note?: string;
}

const NO: Rule = { kind: 'deny' };
const YES: Rule = { kind: 'always' };
const OWN: Rule = { kind: 'own' };
const OWN_LISTING: Rule = { kind: 'own_listing' };
const NOT_LISTER: Rule = { kind: 'not_lister' };
const OPEN_REPORT: Rule = { kind: 'open_report' };
const NON_STAFF_TARGET: Rule = { kind: 'non_staff_target' };

/** Attaches the document's parenthetical to a shared rule constant. */
const note = (rule: Rule, text: string): Rule => ({ ...rule, note: text });

// ---------------------------------------------------------------------------
// Matrix
// ---------------------------------------------------------------------------

export interface MatrixRow {
  /** The row label as `docs/architecture/permission-matrix.md` writes it. */
  label: string;
  /**
   * `read` keys survive `status = 'suspended'`; `write` keys do not (spec §1).
   * Separation of duties applies to `write` keys only.
   */
  mode: 'read' | 'write';
  cells: Record<Column, Rule>;
}

type Cells5 = readonly [Rule, Rule, Rule, Rule, Rule];

function row(label: string, mode: MatrixRow['mode'], cells: Cells5): MatrixRow {
  const out = {} as Record<Column, Rule>;
  COLUMNS.forEach((c, i) => {
    out[c] = cells[i];
  });
  return { label, mode, cells: out };
}

// The rows below are column-aligned on purpose: they are spec §3 read left to right. Keep them aligned.
//                   user_seeker                          user_lister   moderator          finance   admin
const MATRIX = {
  // ── Listings (lister) ─────────────────────────────────────────────────────
  'listing.create':
    row('listing.create', 'write',
      [note(YES, 'becomes lister'),                        YES,          NO,                NO,       NO]),
  'listing.update':
    row('listing.update / listing.submit', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.submit':
    row('listing.update / listing.submit', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.pause':
    row('listing.pause / listing.resume / listing.archive', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.resume':
    row('listing.pause / listing.resume / listing.archive', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.archive':
    row('listing.pause / listing.resume / listing.archive', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.mark_rented_sold':
    row('listing.mark_rented_sold / listing.reopen', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.reopen':
    row('listing.mark_rented_sold / listing.reopen', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.renew':
    row('listing.renew', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.boost':
    row('listing.boost / listing.boost_cancel', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'listing.boost_cancel':
    row('listing.boost / listing.boost_cancel', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),

  // ── Moderation ────────────────────────────────────────────────────────────
  'listing.approve':
    row('listing.approve / listing.reject', 'write',
      [NO,                                                 NO,           YES,               NO,       YES]),
  'listing.reject':
    row('listing.approve / listing.reject', 'write',
      [NO,                                                 NO,           YES,               NO,       YES]),
  'listing.remove':
    row('listing.remove (take-down)', 'write',
      [NO,                                                 NO,           YES,               NO,       YES]),
  'listing.report':
    row('listing.report', 'write',
      [NOT_LISTER,                                         note(NO, 'own listing'), NO,      NO,       NO]),
  'report.resolve':
    row('report.resolve', 'write',
      [NO,                                                 NO,           YES,               NO,       YES]),

  // ── Verification ──────────────────────────────────────────────────────────
  'verification.submit':
    row('verification.submit', 'write',
      [note(OWN, 'own: the subject is the actor'),         note(OWN, 'own: the subject is the actor'), NO, NO,    NO]),
  'agency.manage':
    row('agency.manage', 'write',
      [note(OWN, 'own: the agency page is the actor’s'),   note(OWN, 'own: the agency page is the actor’s'), NO, NO, NO]),
  'verification.review':
    row('verification.review / verification.revoke', 'write',
      [NO,                                                 NO,           YES,               NO,       YES]),
  'verification.revoke':
    row('verification.review / verification.revoke', 'write',
      [NO,                                                 NO,           YES,               NO,       YES]),

  // ── Chat ──────────────────────────────────────────────────────────────────
  'conversation.start':
    row('conversation.start', 'write',
      [NOT_LISTER,                                         note(OWN, 'own thread'), NO,      NO,       NO]),
  'message.send':
    row('message.send', 'write',
      [note(OWN, 'own thread'),                            note(OWN, 'own thread'), NO,      NO,       NO]),
  'conversation.read':
    row('conversation.read', 'read',
      [note(OWN, 'own thread'),                            note(OWN, 'own thread'), NO,      NO,       NO]),
  'conversation.read_reported':
    row('conversation.read_reported', 'read',
      [NO,                                                 NO,           note(OPEN_REPORT, 'only threads with an open report'), NO, YES]),
  'user.block':
    row('user.block', 'write',
      [YES,                                                YES,          NO,                NO,       NO]),
  // S5.5: every role has a bell, so every role keeps its own switches. `own`: the preferences are the actor's (a suspended account reads, never writes).
  'notification.preferences':
    row('notification.preferences', 'write',
      [note(OWN, 'own preferences'),                       note(OWN, 'own preferences'), note(OWN, 'own preferences'), note(OWN, 'own preferences'), note(OWN, 'own preferences')]),

  // R2.4 (AUD-011): a member's own favorites, saved searches, recently viewed and in-app notifications. `read` mode on purpose: a
  // suspended account keeps them (spec §1) and `requireActiveUser({ write: true })` is what refuses its writes; marking a notice read or
  // deleting one is the person's own UI state, so it is asked as a read. Every role has a bell, so every column is `own`.
  'account.own_data':
    row('account.own_data', 'read',
      [note(OWN, 'own rows'),                              note(OWN, 'own rows'), note(OWN, 'own rows'), note(OWN, 'own rows'), note(OWN, 'own rows')]),

  // A member deletes their OWN account (R3.1, DEC-1, `_delete_my_account`). A `read` key on purpose, like `account.own_data`: it is a write in
  // effect, but a SUSPENDED member may still leave (the decision, and the app stores' rule), so `account_suspended` must not stand in the way;
  // `deleted` is refused everything by the matrix as usual. Staff cannot (an Admin removes a staff account, `_set_profile_status`).
  'account.delete':
    row('account.delete', 'read',
      [note(OWN, 'own: the account is the actor’s'),       note(OWN, 'own: the account is the actor’s'), NO, NO, NO]),

  // ── Offers ────────────────────────────────────────────────────────────────
  'offer.submit':
    row('offer.submit / offer.withdraw', 'write',
      [NOT_LISTER,                                         note(NO, 'own listing'), NO,      NO,       NO]),
  'offer.withdraw':
    row('offer.submit / offer.withdraw', 'write',
      [NOT_LISTER,                                         note(NO, 'own listing'), NO,      NO,       NO]),
  'offer.counter':
    row('offer.counter (either side)', 'write',
      [note(NOT_LISTER, 'seeker side'),                    note(OWN_LISTING, 'lister side'), NO, NO,    NO]),
  'offer.accept':
    row('offer.accept / offer.decline', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'offer.decline':
    row('offer.accept / offer.decline', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),

  // ── Viewings and contact ──────────────────────────────────────────────────
  'viewing.request':
    row('viewing.request / viewing.cancel', 'write',
      [NOT_LISTER,                                         note(NO, 'own listing'), NO,      NO,       NO]),
  'viewing.cancel':
    row('viewing.request / viewing.cancel', 'write',
      [NOT_LISTER,                                         note(NO, 'own listing'), NO,      NO,       NO]),
  'viewing.confirm':
    row('viewing.confirm / viewing.decline / viewing.reschedule', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'viewing.decline':
    row('viewing.confirm / viewing.decline / viewing.reschedule', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'viewing.reschedule':
    row('viewing.confirm / viewing.decline / viewing.reschedule', 'write',
      [NO,                                                 OWN_LISTING,  NO,                NO,       NO]),
  'contact.reveal_phone':
    row('contact.reveal_phone', 'write',
      [NOT_LISTER,                                         note(NO, 'own'), NO,             NO,       NO]),
  // Contact preferences: which of Call / WhatsApp / Telegram a lister offers. `own` on both user columns (a seeker who lists later keeps it); staff cannot list, so NO.
  'contact.preferences':
    row('contact.preferences', 'write',
      [note(OWN, 'own contact preferences'),               note(OWN, 'own contact preferences'), NO, NO,   NO]),

  // ── Money ─────────────────────────────────────────────────────────────────
  'order.create':
    row('order.create', 'write',
      [note(YES, 'own, by construction: the service writes user_id = the actor'), note(YES, 'own, by construction'), NO, NO, NO]),
  'order.cancel':
    row('order.cancel / payment.submit_receipt', 'write',
      [note(OWN, 'own'),                                   note(OWN, 'own'), NO,            NO,       NO]),
  'subscription.manage':
    row('subscription.manage', 'write',
      [note(OWN, 'own'),                                   note(OWN, 'own'), NO,            NO,       NO]),
  'payment.submit_receipt':
    row('order.cancel / payment.submit_receipt', 'write',
      [note(OWN, 'own'),                                   note(OWN, 'own'), NO,            NO,       NO]),
  'payment.confirm':
    row('payment.confirm / payment.reject', 'write',
      [NO,                                                 NO,           NO,                YES,      YES]),
  'payment.reject':
    row('payment.confirm / payment.reject', 'write',
      [NO,                                                 NO,           NO,                YES,      YES]),
  'payment.refund':
    row('payment.refund / entitlement.grant', 'write',
      [NO,                                                 NO,           NO,                YES,      YES]),
  'entitlement.grant':
    row('payment.refund / entitlement.grant', 'write',
      [NO,                                                 NO,           NO,                YES,      YES]),
  'invoice.read':
    row('invoice.read', 'read',
      [note(OWN, 'own'),                                   note(OWN, 'own'), NO,            YES,      YES]),

  // ── Admin console ─────────────────────────────────────────────────────────
  'catalog.manage':
    row('catalog.manage / plan.manage / bank_account.manage', 'write',
      [NO,                                                 NO,           NO,                NO,       YES]),
  'plan.manage':
    row('catalog.manage / plan.manage / bank_account.manage', 'write',
      [NO,                                                 NO,           NO,                NO,       YES]),
  'bank_account.manage':
    row('catalog.manage / plan.manage / bank_account.manage', 'write',
      [NO,                                                 NO,           NO,                NO,       YES]),
  'user.suspend':
    row('user.suspend / user.reinstate', 'write',
      [NO,                                                 NO,           note(NON_STAFF_TARGET, 'plain users only'), NO, YES]),
  'user.reinstate':
    row('user.suspend / user.reinstate', 'write',
      [NO,                                                 NO,           note(NON_STAFF_TARGET, 'plain users only'), NO, YES]),
  'staff.manage':
    row('staff.manage (grant or revoke staff roles)', 'write',
      [NO,                                                 NO,           NO,                NO,       YES]),
  'location.manage':
    row('location.manage / settings.manage / feature_flag.manage', 'write',
      [NO,                                                 NO,           NO,                NO,       YES]),
  'settings.manage':
    row('location.manage / settings.manage / feature_flag.manage', 'write',
      [NO,                                                 NO,           NO,                NO,       YES]),
  'feature_flag.manage':
    row('location.manage / settings.manage / feature_flag.manage', 'write',
      [NO,                                                 NO,           NO,                NO,       YES]),
  'audit.read':
    row('audit.read', 'read',
      [NO,                                                 NO,           note(OWN, 'own actions'), note(OWN, 'own actions'), YES]),
  'report.revenue':
    row('report.revenue', 'read',
      [NO,                                                 NO,           NO,                YES,      YES]),
  'analytics.listing':
    row('analytics.listing (views, leads)', 'read',
      [NO,                                                 OWN_LISTING,  NO,                NO,       YES]),
  'import.manage':
    row('import.manage (agent inventory import)', 'write',
      [NO,                                                 NO,           NO,                NO,       YES]),
} satisfies Record<string, MatrixRow>;

export type Action = keyof typeof MATRIX;

export const PERMISSION_MATRIX: Readonly<Record<Action, MatrixRow>> = MATRIX;

export const ACTIONS = Object.keys(MATRIX) as Action[];

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

const isStaff = (role: ActorRole): boolean => (STAFF_ROLES as readonly string[]).includes(role);

function evaluate(rule: Rule, actor: Actor, resource: ResourceScope): boolean {
  switch (rule.kind) {
    case 'deny':
      return false;
    case 'always':
      return true;
    case 'own':
      return resource.ownerId === actor.id || (resource.participantIds?.includes(actor.id) ?? false);
    case 'own_listing':
      return resource.listingOwnerId === actor.id;
    case 'not_lister':
      return !!resource.listingOwnerId && resource.listingOwnerId !== actor.id;
    case 'open_report':
      return resource.hasOpenReport === true;
    case 'non_staff_target':
      return !!resource.targetRole && !isStaff(resource.targetRole);
  }
}

/** Is the row the actor's own, for separation of duties? */
function isOwnRow(actor: Actor, resource: ResourceScope): boolean {
  return resource.ownerId === actor.id || resource.listingOwnerId === actor.id;
}

/** The role-and-relationship decision, before status is applied. */
function grants(actor: Actor, def: MatrixRow, resource: ResourceScope): boolean {
  const staff = isStaff(actor.role);
  for (const column of columnsFor(actor.role)) {
    const rule = def.cells[column];
    if (!evaluate(rule, actor, resource)) continue;
    // Separation of duties: staff do not act on their own rows. `own` is the grant that asks for ownership.
    if (staff && def.mode === 'write' && rule.kind !== 'own' && isOwnRow(actor, resource)) continue;
    return true;
  }
  return false;
}

/** `deleted` is denied everything; `suspended` keeps reads and loses writes (spec §1). */
function statusAllows(actor: Actor, def: MatrixRow): boolean {
  if (actor.status === 'deleted') return false;
  if (actor.status === 'suspended' && def.mode === 'write') return false;
  return true;
}

/**
 * May `actor` perform `action` on the row `resource` describes?
 *
 * The authoritative decision. Taken inside the write transaction, on facts loaded there. Unknown actions
 * are denied.
 */
export function can(actor: Actor, action: Action, resource: ResourceScope = {}): boolean {
  const def = PERMISSION_MATRIX[action];
  if (!def) return false;
  if (!statusAllows(actor, def)) return false;
  return grants(actor, def, resource);
}

/**
 * Could this actor's **role** ever perform `action`, on some row?
 *
 * The resource-free pre-flight for a list, a search or a queue, where there is no single row to load. It
 * answers "is this key in this role's repertoire at all": true when any of the actor's columns holds
 * something other than `✗`. It ignores ownership, relationship and separation of duties, and it applies
 * status. **A `couldAct` pass is never an authorization**; the grant still has to come from
 * `can()`/`assertCan()` against the real row, or from a query filtered to the actor's own rows.
 */
export function couldAct(actor: Actor, action: Action): boolean {
  const def = PERMISSION_MATRIX[action];
  if (!def) return false;
  if (!statusAllows(actor, def)) return false;
  return columnsFor(actor.role).some((column) => def.cells[column].kind !== 'deny');
}

/** Why a denied actor was denied, for the error the caller returns. */
export type DenialReason = 'forbidden' | 'account_suspended';

/**
 * `account_suspended` when the role could have done this and only the suspension stands in the way; otherwise
 * `forbidden`. A suspended user is told to contact support only for something they were allowed to do.
 */
export function denialReason(actor: Actor, action: Action, resource: ResourceScope = {}): DenialReason {
  const def = PERMISSION_MATRIX[action];
  if (def && actor.status === 'suspended' && def.mode === 'write' && grants(actor, def, resource)) {
    return 'account_suspended';
  }
  return 'forbidden';
}

/** `denialReason` for the resource-free pre-flight: the role has a column that is not `✗`, and only suspension refuses. */
export function couldActDenialReason(actor: Actor, action: Action): DenialReason {
  const def = PERMISSION_MATRIX[action];
  const roleHasIt = !!def && columnsFor(actor.role).some((column) => def.cells[column].kind !== 'deny');
  return def && roleHasIt && actor.status === 'suspended' && def.mode === 'write' ? 'account_suspended' : 'forbidden';
}

/** The `AppError` a denial produces, for the `ServerActionResult` return path. */
export function forbidden(action: Action, detail?: string, reason: DenialReason = 'forbidden'): AppError {
  if (reason === 'account_suspended') {
    return appError('ASSIGNMENT_BLOCKED', detail ?? 'Your account is suspended. Contact support.');
  }
  const def = PERMISSION_MATRIX[action];
  const what = def ? def.label : action;
  return appError('FORBIDDEN', detail ?? `You are not allowed to ${what}.`);
}

/** Thrown by `assertCan`. Carries the `AppError` the action layer returns and the wire reason apps/api maps. */
export class PermissionDeniedError extends Error {
  readonly appError: AppError;
  readonly action: Action;
  /** `account_suspended` is a wire code of its own (spec §1); everything else is `forbidden`. */
  readonly reason: DenialReason;

  constructor(action: Action, detail?: string, reason: DenialReason = 'forbidden') {
    const e = forbidden(action, detail, reason);
    super(e.message);
    this.name = 'PermissionDeniedError';
    this.action = action;
    this.reason = reason;
    this.appError = e;
  }
}

export function isPermissionDenied(e: unknown): e is PermissionDeniedError {
  return e instanceof PermissionDeniedError;
}

/**
 * `can()` or throw. For service functions inside a `try`/`catch` that maps to `ServerActionResult`, and for
 * `apps/api` handlers, which map the thrown error to `403 forbidden` or `403 account_suspended`.
 */
export function assertCan(actor: Actor, action: Action, resource: ResourceScope = {}, detail?: string): void {
  if (!can(actor, action, resource)) throw new PermissionDeniedError(action, detail, denialReason(actor, action, resource));
}

/**
 * `couldAct` or throw, for an operation whose resource is a *set* the caller is about to query rather than
 * one row: a list, a search, a queue. The role capability is checked here and the scope is applied *in the
 * query*, as a filter, so an out-of-scope row is never returned rather than returned and then refused.
 */
export function assertCouldAct(actor: Actor, action: Action, detail?: string): void {
  if (!couldAct(actor, action)) throw new PermissionDeniedError(action, detail, couldActDenialReason(actor, action));
}
