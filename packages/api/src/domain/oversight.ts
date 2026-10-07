/**
 * Management oversight of requirements (implementation plan Stage 3, Phase 3.6).
 *
 * `/admin/requirements` is one route with three audiences (stage-3.md route
 * table): an advisor sees *their* briefs (`getMyRequirements`), intake sees the
 * `new` / `qualifying` ones in their cities, and the management roles see the
 * lot with an advisor filter. This module is the third and second of those — the
 * advisor's own list is `advisor-queues.ts` and is untouched.
 *
 * ---------------------------------------------------------------------------
 * Scope is a query filter, never a post-filter
 * ---------------------------------------------------------------------------
 * Same rule as `intake-queues.ts`, and the same helper: `requirementScopeWhere`
 * is `requirement.read`'s scope as a `where` fragment, so an out-of-scope row is
 * never returned rather than returned and then refused. The user-supplied
 * city / sub-city / advisor filters are ANDed **onto** it — they can only narrow,
 * so passing another city's id returns nothing instead of leaking that city.
 *
 * ---------------------------------------------------------------------------
 * "Needs reassignment" is derived
 * ---------------------------------------------------------------------------
 * It is `ADVISOR_INACTIVE_WHERE` from `assignment.ts` — the predicate the
 * stand-alone "Needs reassignment" list already uses — and nothing is stored. A
 * `paused`-because-the-advisor-was-revoked requirement is covered by it for free:
 * `ck_req_owner_when_live` keeps the (now inactive) advisor on the row.
 *
 * ---------------------------------------------------------------------------
 * Bulk reassign is N single reassigns
 * ---------------------------------------------------------------------------
 * There is deliberately no bulk write path. Each requirement goes through
 * `reassignRequirement`, so the matrix, the optimistic `expectedCurrent` guard,
 * the mandatory note, the history row and the notification are exactly the ones a
 * single reassignment gets — a bulk action that skipped any of them would be a
 * second, weaker way to move a brief. Each row runs in its own transaction and
 * reports its own outcome, so one stale or ineligible row never rolls back the
 * rest.
 */

import { prisma, type Prisma, type RequirementStatus } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';
import { type Db } from './customers';
import { DomainError, isDomainError } from './errors';
import { ADVISOR_INACTIVE_WHERE, reassignRequirement } from './assignment';
import { requirementScopeWhere } from './intake-queues';
import { type OversightFilters, type OversightStatusFilter } from './oversight-filters';
import { assertCouldAct, isPermissionDenied, type Actor } from './permissions';
import { CLOSED_STATUSES, INTAKE_STATUSES, OPEN_STATUSES } from './requirements';

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export * from './oversight-filters';

/** The statuses a filter value means. */
export function statusesFor(filter: OversightStatusFilter | null | undefined): readonly RequirementStatus[] {
  switch (filter ?? 'open') {
    case 'open':
      return OPEN_STATUSES;
    case 'closed':
      return CLOSED_STATUSES;
    default:
      return [filter as RequirementStatus];
  }
}

const DAY_MS = 86_400_000;
export const OVERSIGHT_CAP = 300;

/**
 * The `where` an actor's oversight list means for these filters. Pure — the one
 * place the scope, the filters and the intake pin are combined, so the test can
 * assert on it without a database.
 */
export function oversightWhere(
  actor: Actor,
  filters: OversightFilters = {},
  now: Date = new Date(),
): Prisma.PropertyRequirementWhereInput {
  const intake = actor.role === 'intake_agent';
  const statuses = intake ? INTAKE_STATUSES : statusesFor(filters.status);

  const and: Prisma.PropertyRequirementWhereInput[] = [requirementScopeWhere(actor)];
  and.push({ status: { in: [...statuses] } });
  if (filters.cityId) and.push({ city_id: filters.cityId });
  if (filters.subCityId) and.push({ primary_sub_city_id: filters.subCityId });
  if (filters.advisorId) and.push({ current_advisor_id: filters.advisorId });
  if (filters.unassigned) and.push({ current_advisor_id: null, status: { in: [...INTAKE_STATUSES] } });
  if (filters.minAgeDays && filters.minAgeDays > 0) {
    and.push({ created_at: { lte: new Date(now.getTime() - filters.minAgeDays * DAY_MS) } });
  }
  if (filters.needsReassignment) {
    and.push({ status: { in: [...OPEN_STATUSES] } }, ADVISOR_INACTIVE_WHERE);
  }
  return { AND: and };
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

export interface OversightRow {
  id: string;
  status: RequirementStatus;
  customer: { id: string; name: string | null };
  advisor: { id: string; name: string | null; assignmentStatus: string | null } | null;
  /** The owner is blocked / revoked / gone — derived, see the header. */
  needsReassignment: boolean;
  city: string;
  subCity: string | null;
  criteria: {
    purpose: string | null;
    propertyTypes: string[];
    subCity: string | null;
    budgetMax: string | null;
    bedroomsMin: number | null;
  };
  liveOffers: number;
  liveShowings: number;
  lastActivityAt: Date;
  createdAt: Date;
  ageDays: number;
}

export interface OversightResult {
  rows: OversightRow[];
  /** True when more rows matched than the cap returned. */
  truncated: boolean;
}

const LIVE_OFFER_STATES = ['draft', 'submitted', 'countered'] as const;
const LIVE_SHOWING_STATES = ['requested', 'confirmed', 'in_progress'] as const;

/** The weaker of the profile mirror and the per-role row (`assignment.ts#weakerStatus`, kept local to stay unexported). */
function weaker(a: string | null, b: string | null): string | null {
  if (a === 'revoked' || b === 'revoked') return 'revoked';
  if (a === 'blocked' || b === 'blocked') return 'blocked';
  return a ?? b;
}

/**
 * Requirements in the actor's scope, stalest first (a brief nobody has touched
 * for the longest is the one oversight exists to find), with the owner's state
 * and the live work hanging off each.
 */
export async function listRequirementsOversight(
  actor: Actor,
  filters: OversightFilters = {},
  opts: { now?: Date } = {},
  db: Db = prisma,
): Promise<OversightResult> {
  assertCouldAct(actor, 'requirement.read');
  if (actor.role === 'advisor') {
    // An advisor's own list is `getMyRequirements`; this one is for the roles that watch others.
    throw new DomainError('forbidden', { detail: 'advisors use their own requirement list' });
  }
  const now = opts.now ?? new Date();
  const take = Math.min(Math.max(filters.limit ?? OVERSIGHT_CAP, 1), OVERSIGHT_CAP);

  const rows = await db.propertyRequirement.findMany({
    where: oversightWhere(actor, filters, now),
    orderBy: [{ last_activity_at: 'asc' }, { id: 'asc' }],
    take: take + 1,
    select: {
      id: true,
      status: true,
      purpose: true,
      property_types: true,
      budget_max: true,
      bedrooms_min: true,
      last_activity_at: true,
      created_at: true,
      city: { select: { name: true } },
      primary_sub_city: { select: { name: true } },
      customer: { select: { id: true, full_name: true } },
      current_advisor: {
        select: {
          id: true,
          full_name: true,
          assignment_status: true,
          deleted_at: true,
          advisor: { select: { assignment_status: true } },
        },
      },
      _count: {
        select: {
          offers: { where: { status_v2: { in: [...LIVE_OFFER_STATES] } } },
          showings: { where: { status_v2: { in: [...LIVE_SHOWING_STATES] } } },
        },
      },
    },
  });

  const truncated = rows.length > take;
  return {
    truncated,
    rows: rows.slice(0, take).map((r) => {
      const a = r.current_advisor;
      const assignmentStatus = a ? weaker(a.assignment_status, a.advisor?.assignment_status ?? null) : null;
      const live = (OPEN_STATUSES as readonly RequirementStatus[]).includes(r.status);
      const inactive = !!a && (assignmentStatus !== 'active' || a.advisor === null || a.deleted_at !== null);
      return {
        id: r.id,
        status: r.status,
        customer: { id: r.customer.id, name: r.customer.full_name },
        advisor: a ? { id: a.id, name: a.full_name, assignmentStatus } : null,
        needsReassignment: live && inactive,
        city: r.city.name,
        subCity: r.primary_sub_city?.name ?? null,
        criteria: {
          purpose: r.purpose,
          propertyTypes: r.property_types,
          subCity: r.primary_sub_city?.name ?? null,
          budgetMax: r.budget_max?.toString() ?? null,
          bedroomsMin: r.bedrooms_min,
        },
        liveOffers: r._count.offers,
        liveShowings: r._count.showings,
        lastActivityAt: r.last_activity_at,
        createdAt: r.created_at,
        ageDays: Math.max(0, Math.floor((now.getTime() - r.created_at.getTime()) / DAY_MS)),
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Advisors in reach (the filter and the bulk target)
// ---------------------------------------------------------------------------

export interface ScopeAdvisor {
  id: string;
  fullName: string | null;
  subCityId: string;
  subCityName: string;
  assignmentStatus: string;
  /** Only an active advisor can be a reassignment target (`advisor_not_eligible`). */
  eligible: boolean;
  /** Live requirements they currently own. */
  liveRequirements: number;
}

/**
 * Advisors the actor can see, for the advisor filter and the bulk-reassign
 * picker: `super_admin` all, `city_admin` their city's, `subcity_admin` their
 * sub-city's. Gated on `requirement.reassign` — it is the picker for that action,
 * and the roles that hold it are exactly the roles with an advisor roster.
 */
export async function listScopeAdvisors(actor: Actor, db: Db = prisma): Promise<ScopeAdvisor[]> {
  assertCouldAct(actor, 'requirement.reassign');

  let where: Prisma.AdvisorProfileWhereInput;
  switch (actor.role) {
    case 'super_admin':
      where = {};
      break;
    case 'city_admin':
    case 'intake_agent':
      where = { assigned_sub_city: { city_id: { in: [...(actor.cityIds ?? [])] } } };
      break;
    case 'subcity_admin':
      where = { assigned_sub_city_id: { in: [...(actor.subCityIds ?? [])] } };
      break;
    default:
      return [];
  }

  const rows = await db.advisorProfile.findMany({
    where: { ...where, profile: { deleted_at: null } },
    select: {
      id: true,
      assigned_sub_city_id: true,
      assigned_sub_city: { select: { name: true } },
      assignment_status: true,
      profile: { select: { full_name: true, assignment_status: true } },
    },
    orderBy: [{ assigned_sub_city: { name: 'asc' } }, { profile: { full_name: 'asc' } }],
  });

  const ids = rows.map((r) => r.id);
  const loads =
    ids.length === 0
      ? []
      : await db.propertyRequirement.groupBy({
          by: ['current_advisor_id'],
          where: { current_advisor_id: { in: ids }, status: { in: [...OPEN_STATUSES] } },
          _count: { _all: true },
        });
  const loadById = new Map(loads.map((l) => [l.current_advisor_id as string, l._count._all]));

  return rows.map((r) => {
    const status = weaker(r.profile.assignment_status, r.assignment_status) ?? 'active';
    return {
      id: r.id,
      fullName: r.profile.full_name,
      subCityId: r.assigned_sub_city_id,
      subCityName: r.assigned_sub_city.name,
      assignmentStatus: status,
      eligible: status === 'active',
      liveRequirements: loadById.get(r.id) ?? 0,
    };
  });
}

// ---------------------------------------------------------------------------
// Bulk reassign
// ---------------------------------------------------------------------------

export const BULK_REASSIGN_MAX = 100;

export interface BulkReassignItem {
  requirementId: string;
  /** The advisor the **screen** read, so a stale row loses rather than overwrites. */
  expectedAdvisorId?: string | null;
}

export interface BulkReassignOutcome {
  requirementId: string;
  ok: boolean;
  /** A domain / matrix / SQL code when `ok` is false (`assignment_conflict`, `forbidden`, …). */
  code: string | null;
}

export interface BulkReassignResult {
  toAdvisorId: string;
  moved: number;
  failed: number;
  outcomes: BulkReassignOutcome[];
}

function codeOf(e: unknown): string {
  if (isDomainError(e)) return e.code;
  if (isPermissionDenied(e)) return e.appError.code;
  // The SQL core's bare RAISE EXCEPTION text is the code (`advisor_not_eligible`, …).
  return extractPgMessage(e);
}

/**
 * Hand several briefs to one advisor, with one note.
 *
 * Each requirement is its own `reassignRequirement` call — see the header. The
 * note is mandatory for the same reason it is on a single reassignment, and is
 * checked **once, up front**, so an empty note fails the whole call instead of
 * N times. `db` is for tests: with one, the rows share its transaction and each is
 * wrapped in a SAVEPOINT so a failure does not poison the rest.
 */
export async function bulkReassignRequirements(
  items: readonly BulkReassignItem[],
  toAdvisorId: string,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<BulkReassignResult> {
  assertCouldAct(actor, 'requirement.reassign');
  if (!note?.trim()) {
    throw new DomainError('reassignment_note_required', {
      detail: 'a manual reassignment records why the resolver was overridden',
    });
  }
  const unique = [...new Map(items.map((i) => [i.requirementId, i])).values()];
  if (unique.length === 0) throw new DomainError('invalid_input', { detail: 'no requirements selected' });
  if (unique.length > BULK_REASSIGN_MAX) {
    throw new DomainError('invalid_input', { detail: `at most ${BULK_REASSIGN_MAX} requirements per bulk reassign` });
  }

  const outcomes: BulkReassignOutcome[] = [];
  let savepoint = 0;
  for (const item of unique) {
    const run = () =>
      reassignRequirement(
        item.requirementId,
        toAdvisorId,
        note,
        actor,
        item.expectedAdvisorId === undefined ? {} : { expectedCurrent: item.expectedAdvisorId },
        db,
      );
    const name = `sp_bulk_reassign_${++savepoint}`;
    try {
      if (db) await db.$executeRawUnsafe(`SAVEPOINT ${name}`);
      await run();
      if (db) await db.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
      outcomes.push({ requirementId: item.requirementId, ok: true, code: null });
    } catch (e) {
      if (db) await db.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
      outcomes.push({ requirementId: item.requirementId, ok: false, code: codeOf(e) });
    }
  }

  const moved = outcomes.filter((o) => o.ok).length;
  return { toAdvisorId, moved, failed: outcomes.length - moved, outcomes };
}

// ---------------------------------------------------------------------------
// One advisor's live requirements (the user detail page)
// ---------------------------------------------------------------------------

export interface AdvisorLiveRequirement {
  id: string;
  status: RequirementStatus;
  customerName: string | null;
  lastActivityAt: Date;
}

/**
 * The live requirements an advisor owns, for the user detail's "Reassign all".
 * Authorized as `requirement.reassign` (an advisor never reaches it) and scoped
 * the way the bulk write will be judged, so the list never shows a brief the
 * button could not move.
 */
export async function getAdvisorLiveRequirements(
  advisorId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<AdvisorLiveRequirement[]> {
  assertCouldAct(actor, 'requirement.read');
  assertCouldAct(actor, 'requirement.reassign');
  const rows = await db.propertyRequirement.findMany({
    where: {
      AND: [requirementScopeWhereForAdvisorRoster(actor), { current_advisor_id: advisorId }, { status: { in: [...OPEN_STATUSES] } }],
    },
    orderBy: { last_activity_at: 'asc' },
    take: BULK_REASSIGN_MAX + 1,
    select: { id: true, status: true, last_activity_at: true, customer: { select: { full_name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    customerName: r.customer.full_name,
    lastActivityAt: r.last_activity_at,
  }));
}

/**
 * Whose briefs an admin may see on an advisor's page. `subcity_admin`'s
 * `requirement.reassign` cell is "advisors of own sub-city", so for them the
 * roster is the advisor, not the brief's place — the advisor's own sub-city
 * decides, exactly as in `listRequirementsNeedingReassignment`.
 */
function requirementScopeWhereForAdvisorRoster(actor: Actor): Prisma.PropertyRequirementWhereInput {
  if (actor.role === 'subcity_admin') {
    return { current_advisor: { advisor: { assigned_sub_city_id: { in: [...(actor.subCityIds ?? [])] } } } };
  }
  return requirementScopeWhere(actor);
}

// ---------------------------------------------------------------------------
// Requirements interested in a listing (the listing detail page)
// ---------------------------------------------------------------------------

export interface ListingRequirementRow {
  requirementId: string;
  status: RequirementStatus;
  /** The shortlist row's own status: suggested / interested / rejected / unavailable. */
  shortlistStatus: string;
  source: string;
  customerName: string | null;
  advisorName: string | null;
  addedAt: Date;
}

/**
 * The listing's own place, as the actor's scope reads it: sub-city for a
 * `subcity_admin`, city for the city roles, and for the ownership-scoped advisor
 * the requirement itself. Fail-closed for any role the matrix does not place — so
 * a role that can reach the listing page but holds no requirement scope (a broker)
 * gets nothing rather than every requirement.
 */
function listingRequirementsWhere(actor: Actor): Prisma.RequirementListingWhereInput {
  switch (actor.role) {
    case 'super_admin':
      return {};
    case 'subcity_admin':
      return { listing: { sub_city_id: { in: [...(actor.subCityIds ?? [])] } } };
    case 'city_admin':
    case 'intake_agent':
    case 'city_finance':
      return { listing: { sub_city: { city_id: { in: [...(actor.cityIds ?? [])] } } } };
    case 'advisor':
      return { requirement: requirementScopeWhere(actor) };
    default:
      return { id: { in: [] } };
  }
}

/**
 * Requirements that have this listing on their shortlist — what the legacy "leads
 * on this listing" count became. Names only: no phone, no criteria. Scoped by the
 * **listing's** place (`listingRequirementsWhere`), inside the query, so an admin
 * reading another city's listing sees nobody.
 */
export async function getRequirementsForListing(
  listingId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<ListingRequirementRow[]> {
  assertCouldAct(actor, 'requirement.read');
  const rows = await db.requirementListing.findMany({
    where: { AND: [{ listing_id: listingId }, listingRequirementsWhere(actor)] },
    orderBy: { created_at: 'desc' },
    take: 100,
    select: {
      status: true,
      source: true,
      created_at: true,
      requirement: {
        select: {
          id: true,
          status: true,
          customer: { select: { full_name: true } },
          current_advisor: { select: { full_name: true } },
        },
      },
    },
  });
  return rows.map((r) => ({
    requirementId: r.requirement.id,
    status: r.requirement.status,
    shortlistStatus: r.status,
    source: r.source,
    customerName: r.requirement.customer.full_name,
    advisorName: r.requirement.current_advisor?.full_name ?? null,
    addedAt: r.created_at,
  }));
}
