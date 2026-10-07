/**
 * The intake inbox and dashboard (implementation plan Stage 2, Phase 2.4).
 *
 * ---------------------------------------------------------------------------
 * Five queues become two kinds of row
 * ---------------------------------------------------------------------------
 * `call-center-inbox.ts` merged five heterogeneous sources — pending contact
 * attempts, pending property requests, the advisor offer queue, the ghost queue
 * and the lister-verification chase — into one projection, capped each source at
 * 100 rows, and sorted the union in application code because no cursor could
 * span five id spaces. Three of the five were platform-wide with no scoping at
 * all, which its own header admits.
 *
 * There are two things in an intake agent's inbox now, and they are both rows of
 * the same workflow:
 *
 *   - an **open inquiry** — somebody made contact and nobody has answered yet;
 *   - a **requirement in `new` or `qualifying`** — we know who they are and what
 *     they want, and it is not in an advisor's hands yet.
 *
 * The other three sources are not intake's work at all. Offers and ghosts belong
 * to the advisor who owns the requirement (Phase 2.5's advisor queues); the
 * lister chase is about the property side and keeps its own queue.
 *
 * ---------------------------------------------------------------------------
 * The SLA is derived, never stored
 * ---------------------------------------------------------------------------
 * `workflow_diagnosis.md` §4: "The SLA is computed from `created_at` plus
 * config. A cron writing a boolean is a second source of truth." So
 * `Lead.sla_due_at` / `sla_breached` / `escalated_at` and `cron/sla-breach.ts`
 * are gone, and `getIntakeSlaState` is a pure function of the row, the clock and
 * `system_configuration.intake_sla_minutes`. Nothing in this module writes.
 *
 * Of `call-center-sla.ts`'s five mechanisms, two are re-homed here — the attempt
 * expiry warning (mechanism 2) and the request aging threshold (mechanism 3),
 * which are what inquiries and requirements inherit. Mechanism 5, the Lead SLA,
 * is deleted rather than moved: it was the stored one.
 *
 * ---------------------------------------------------------------------------
 * Scope is a query filter, never a post-filter
 * ---------------------------------------------------------------------------
 * A queue has no single `ResourceScope`, so `assertCan(actor, action, {})` is
 * the wrong question — an empty scope is fail-closed and would deny every scoped
 * role before the query ran. The capability is checked with `assertCouldAct` and
 * the scope is applied **inside** the query, so an out-of-scope row is never
 * returned rather than returned and then refused (`domain/permissions.ts`'s own
 * note, and the shape of `workflow_diagnosis.md` §6.12).
 *
 * The filter mirrors `canReachInquiry` / `canReachCustomer` exactly, including
 * the placeless-customer fallback: a customer captured mid-call has no city yet,
 * and is reachable only by whoever captured them. `grantsInOwnScope` is what
 * decides whether that branch may be included at all, so the queue cannot hand
 * out rows the per-row check would then refuse.
 */

import { prisma, type InquiryChannel, type PropertyType, type RequirementStatus } from '@Gezalink/database';

import { assertCouldAct, can, type Actor, type ResourceScope } from './permissions';
import { grantsInOwnScope, maskContactValue, type Db } from './customers';
import { isAwaitingAdvisor, INTAKE_STATUSES } from './requirements';

// ---------------------------------------------------------------------------
// SLA
// ---------------------------------------------------------------------------

export type IntakeSlaState = 'normal' | 'warning' | 'breached';

/**
 * How close to its expiry a guest dial tap has to be before it is flagged.
 * `ATTEMPT_EXPIRY_WARNING_MINUTES` in `call-center-sla.ts`, carried over
 * unchanged — it was declared three times before that module existed.
 */
export const INQUIRY_EXPIRY_WARNING_MINUTES = 30;

/**
 * The fallback when `system_configuration.intake_sla_minutes` cannot be read.
 * 1440 = 24h = `REQUEST_AGING_HOURS`, the find-me aging threshold this replaces,
 * and the column's own default.
 */
export const DEFAULT_INTAKE_SLA_MINUTES = 1440;

/**
 * Fraction of the window after which a requirement is flagged but not yet
 * overdue. The old mechanisms had no warning state for requests at all — they
 * went straight from normal to aged — so this is an addition, and it is a
 * fraction rather than a second configurable number because one knob an
 * operator understands beats two they have to keep consistent.
 */
export const INTAKE_SLA_WARNING_FRACTION = 0.75;

/** What `getIntakeSlaState` needs about a row. Deliberately not the row itself. */
export interface IntakeSlaInput {
  kind: 'inquiry' | 'requirement';
  createdAt: Date;
  /** Dial taps only. A hand-logged inquiry has none and ages like a requirement. */
  expiresAt?: Date | null;
}

/**
 * The one SLA derivation. Pure: no clock of its own, no database, no config
 * lookup — all three are arguments, which is what lets the suite assert the
 * boundaries instead of sleeping.
 *
 * An inquiry with a TTL is judged against it: `breached` once the window has
 * closed and the expiry sweep has not yet run, `warning` in the last
 * `INQUIRY_EXPIRY_WARNING_MINUTES`. `attemptSlaState` had no breached state
 * because the cron was assumed to have swept first; that assumption is exactly
 * what hides a stalled cron, so the state exists here.
 *
 * Everything else — a requirement, or a hand-logged inquiry with no TTL — is
 * judged on age against `slaMinutes`.
 */
export function getIntakeSlaState(
  row: IntakeSlaInput,
  opts: { slaMinutes?: number; now?: Date } = {},
): IntakeSlaState {
  const now = opts.now ?? new Date();
  const slaMinutes = opts.slaMinutes && opts.slaMinutes > 0 ? opts.slaMinutes : DEFAULT_INTAKE_SLA_MINUTES;

  if (row.kind === 'inquiry' && row.expiresAt) {
    const left = row.expiresAt.getTime() - now.getTime();
    if (left <= 0) return 'breached';
    return left <= INQUIRY_EXPIRY_WARNING_MINUTES * 60_000 ? 'warning' : 'normal';
  }

  const ageMinutes = (now.getTime() - row.createdAt.getTime()) / 60_000;
  if (ageMinutes >= slaMinutes) return 'breached';
  return ageMinutes >= slaMinutes * INTAKE_SLA_WARNING_FRACTION ? 'warning' : 'normal';
}

/** Ordering weight: the breached first, then the warned. */
const SLA_WEIGHT: Record<IntakeSlaState, number> = { breached: 0, warning: 1, normal: 2 };

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

/**
 * `requirement.read`'s scope, as a Prisma `where` fragment on
 * `property_requirements`.
 *
 * One switch, mirroring `inRoleScope`: intake and the city roles by city,
 * `subcity_admin` by sub-city, the advisor by ownership, `super_admin`
 * unscoped. A role the matrix does not place returns a predicate that matches
 * nothing — fail-closed, like every other scope decision here.
 */
export function requirementScopeWhere(actor: Actor): Record<string, unknown> {
  switch (actor.role) {
    case 'super_admin':
      return {};
    case 'subcity_admin':
      return { primary_sub_city_id: { in: [...(actor.subCityIds ?? [])] } };
    case 'intake_agent':
    case 'city_admin':
    case 'city_finance':
      return { city_id: { in: [...(actor.cityIds ?? [])] } };
    case 'advisor':
      return { current_advisor_id: actor.id };
    default:
      return { id: { in: [] } };
  }
}

/**
 * The same question for an inquiry, which borrows its place.
 *
 * Three branches, in the order `canReachInquiry` asks them: the listing's
 * sub-city, then any of the customer's requirements, then the
 * placeless-customer fallback — a customer with no requirement and no listing
 * inquiry, reachable by whoever captured them. The third is included only when
 * `grantsInOwnScope` says the actor's role would hold the grant in its own
 * scope, so this never widens past what `canReachInquiry` then allows per row.
 */
export function inquiryScopeWhere(actor: Actor): Record<string, unknown> {
  if (actor.role === 'super_admin') return {};

  const branches: Record<string, unknown>[] = [];
  const placeWhere = requirementScopeWhere(actor);
  const matchesNothing = JSON.stringify(placeWhere) === JSON.stringify({ id: { in: [] } });
  if (matchesNothing) return { id: { in: [] } };

  // The listing's own place. `requirementScopeWhere`'s city/sub-city keys are
  // the requirement's column names, so the listing branch is spelled out rather
  // than reused.
  switch (actor.role) {
    case 'subcity_admin':
      branches.push({ listing: { sub_city_id: { in: [...(actor.subCityIds ?? [])] } } });
      break;
    case 'intake_agent':
    case 'city_admin':
    case 'city_finance':
      branches.push({ listing: { sub_city: { city_id: { in: [...(actor.cityIds ?? [])] } } } });
      break;
    default:
      break;
  }

  // Any of the customer's requirements being in scope makes the customer — and
  // so every inquiry of theirs — reachable.
  branches.push({ customer: { requirements: { some: placeWhere } } });

  // The placeless fallback, narrowed exactly as `canReachCustomer` narrows it.
  if (grantsInOwnScope(actor, 'inquiry.handle')) {
    branches.push({
      customer: {
        created_by_id: actor.id,
        requirements: { none: {} },
        inquiries: { none: { listing_id: { not: null } } },
      },
    });
  }

  return { OR: branches };
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

export interface IntakeInboxFilters {
  channels?: InquiryChannel[];
  subCityIds?: string[];
  propertyTypes?: PropertyType[];
  /** Default: both kinds. */
  kinds?: Array<'inquiry' | 'requirement'>;
  /**
   * Requirement rows only (an inquiry has no requirement status): narrows to
   * `new` and/or `qualifying`. Inquiry rows are dropped when this is set,
   * because "the new ones" is a statement about requirements.
   */
  requirementStatuses?: RequirementStatus[];
  /** Qualified and waiting on an advisor — `qualifyRequirement`'s visible failure. */
  awaitingAdvisor?: boolean;
  /** Only rows in one of these derived SLA states. */
  sla?: IntakeSlaState[];
  pageSize?: number;
  /** Plain numeric offset — see the pagination note on `getIntakeInbox`. */
  cursor?: string | null;
}

export interface IntakeInboxRow {
  kind: 'inquiry' | 'requirement';
  id: string;
  /** Null for a requirement row: a brief has no single channel. */
  channel: InquiryChannel | null;
  /** `open` for an inquiry; the requirement's status otherwise. */
  status: 'open' | RequirementStatus;
  customerId: string | null;
  customerName: string | null;
  /**
   * The best contact for this row, masked unless the actor may read the
   * customer. Null when there is nobody to show — a guest dial tap leaves no
   * contact at all, which is the anti-leakage rule working, not a gap.
   */
  contact: string | null;
  contactMasked: boolean;
  requirementId: string | null;
  listing: { id: string; title: string } | null;
  cityId: string | null;
  subCityId: string | null;
  createdAt: Date;
  ageMinutes: number;
  sla: IntakeSlaState;
  /** Qualified, and no advisor could be assigned. See `domain/requirements.ts`. */
  awaitingAdvisor: boolean;
  /** The customer has a requirement besides this one — not their first time. */
  returning: boolean;
  href: string;
}

const PAGE_DEFAULT = 30;
const PAGE_MAX = 100;
/**
 * Per-kind fetch cap before the merge. Two sources rather than five, but the
 * trade-off `call-center-inbox.ts` made still applies: a keyset cursor spanning
 * two id spaces would have to carry both bounds, for a merge that cannot exceed
 * this many rows.
 */
const SOURCE_CAP = 250;

/** The config the inbox derives its SLA from. One read per call. */
export async function intakeSlaMinutes(db: Db): Promise<number> {
  const row = await db.systemConfiguration.findFirst({
    orderBy: { created_at: 'desc' },
    select: { intake_sla_minutes: true },
  });
  return row?.intake_sla_minutes ?? DEFAULT_INTAKE_SLA_MINUTES;
}

/**
 * Everything waiting on intake, in one list, ordered by how late it is.
 *
 * **Masking.** The matrix decides, per row, from the scope the query already
 * selected — `can(actor, 'customer.read', scope)`. No extra query: the city,
 * sub-city, advisor and customer-profile facts are all in the rows being
 * rendered. An advisor browsing the inbox sees a masked number on a customer
 * who is not theirs; an intake agent in the row's city sees the number they
 * have to dial.
 *
 * **Ordering** is §2.4's: the SLA state first (breached, then warned), then
 * inquiry expiry ahead of requirement age within the same state, then oldest
 * first. An inquiry outranks a requirement at equal urgency because its window
 * closes — a requirement's does not.
 */
export async function getIntakeInbox(
  actor: Actor,
  filters: IntakeInboxFilters = {},
  db: Db = prisma,
): Promise<{ rows: IntakeInboxRow[]; nextCursor: string | null; total: number }> {
  const all = applyInboxFilters(await collectIntakeRows(actor, filters, db), filters);
  const pageSize = Math.min(Math.max(filters.pageSize ?? PAGE_DEFAULT, 1), PAGE_MAX);
  const offset = Math.max(parseInt(filters.cursor ?? '0', 10) || 0, 0);
  return {
    rows: all.slice(offset, offset + pageSize),
    nextCursor: offset + pageSize < all.length ? String(offset + pageSize) : null,
    total: all.length,
  };
}

/**
 * The filters that are about **derived** state, applied to the collected rows.
 *
 * Status, the no-advisor flag and the SLA state cannot be expressed as one SQL
 * predicate across two sources — the SLA is computed, and the flag is a
 * three-column condition on one source only — so they narrow the same row set
 * the dashboard counts. That is also what keeps a tile's number equal to the
 * list it opens: both are this function over `collectIntakeRows`.
 *
 * Pure, so the suite can assert the combinations without a database.
 */
export function applyInboxFilters(rows: IntakeInboxRow[], filters: IntakeInboxFilters): IntakeInboxRow[] {
  const statuses = filters.requirementStatuses?.length ? filters.requirementStatuses : null;
  const sla = filters.sla?.length ? filters.sla : null;
  return rows.filter((r) => {
    if (statuses && (r.kind !== 'requirement' || !statuses.includes(r.status as RequirementStatus))) return false;
    if (filters.awaitingAdvisor && !r.awaitingAdvisor) return false;
    if (sla && !sla.includes(r.sla)) return false;
    return true;
  });
}

/**
 * The whole scoped, sorted row set — what the inbox paginates and what the
 * dashboard counts.
 *
 * The dashboard reads this rather than a second set of SQL predicates on
 * purpose: a count that disagreed with the list underneath it is worse than no
 * count, and the SLA states it reports are derived, so they cannot be counted in
 * SQL at all without re-expressing `getIntakeSlaState` as a date predicate.
 */
async function collectIntakeRows(
  actor: Actor,
  filters: IntakeInboxFilters,
  db: Db,
): Promise<IntakeInboxRow[]> {
  assertCouldAct(actor, 'requirement.read');

  const now = new Date();
  const slaMinutes = await intakeSlaMinutes(db);
  const kinds: ReadonlyArray<'inquiry' | 'requirement'> = filters.kinds?.length
    ? filters.kinds
    : ['inquiry', 'requirement'];

  const wantInquiries = kinds.includes('inquiry');
  const wantRequirements = kinds.includes('requirement');

  const subCityFilter = filters.subCityIds?.length ? filters.subCityIds : null;
  const typeFilter = filters.propertyTypes?.length ? filters.propertyTypes : null;

  const [inquiries, requirements] = await Promise.all([
    wantInquiries
      ? db.inquiry.findMany({
          where: {
            handled_at: null,
            outcome: null,
            // Unexpired: an inquiry past its TTL is the sweep's, and showing it
            // as live work would have the agent ring a window that has closed.
            OR: [{ expires_at: null }, { expires_at: { gt: now } }],
            ...(filters.channels?.length ? { channel: { in: filters.channels } } : {}),
            // One `listing` key: two spreads would silently overwrite each other.
            // A sub-city or property-type filter necessarily excludes the
            // listing-less channels, which is what an agent narrowing by place
            // or by type is asking for.
            ...(subCityFilter || typeFilter
              ? {
                  listing: {
                    ...(subCityFilter ? { sub_city_id: { in: subCityFilter } } : {}),
                    ...(typeFilter ? { property_type: { in: typeFilter } } : {}),
                  },
                }
              : {}),
            AND: [inquiryScopeWhere(actor)],
          },
          orderBy: { created_at: 'asc' },
          take: SOURCE_CAP,
          select: {
            id: true,
            channel: true,
            created_at: true,
            expires_at: true,
            contact_value: true,
            contact_name: true,
            customer_id: true,
            requirement_id: true,
            listing: {
              select: { id: true, title: true, sub_city_id: true, sub_city: { select: { city_id: true } } },
            },
            customer: {
              select: {
                id: true,
                full_name: true,
                profile_id: true,
                _count: { select: { requirements: true } },
                requirements: { select: { current_advisor_id: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    wantRequirements
      ? db.propertyRequirement.findMany({
          where: {
            status: { in: [...INTAKE_STATUSES] },
            ...(subCityFilter ? { primary_sub_city_id: { in: subCityFilter } } : {}),
            ...(typeFilter ? { property_types: { hasSome: typeFilter } } : {}),
            AND: [requirementScopeWhere(actor)],
          },
          orderBy: { created_at: 'asc' },
          take: SOURCE_CAP,
          select: {
            id: true,
            status: true,
            created_at: true,
            city_id: true,
            primary_sub_city_id: true,
            current_advisor_id: true,
            qualified_at: true,
            customer: {
              select: {
                id: true,
                full_name: true,
                profile_id: true,
                _count: { select: { requirements: true } },
                contacts: {
                  where: { kind: 'phone' },
                  orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
                  take: 1,
                  select: { kind: true, value: true },
                },
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const rows: IntakeInboxRow[] = [];

  for (const i of inquiries) {
    const cityId = i.listing?.sub_city.city_id ?? null;
    const subCityId = i.listing?.sub_city_id ?? null;
    const scope: ResourceScope = {
      cityId,
      subCityId,
      currentAdvisorIds: i.customer?.requirements.map((r) => r.current_advisor_id).filter((x): x is string => !!x),
      customerProfileId: i.customer?.profile_id ?? null,
    };
    const open = can(actor, 'customer.read', scope);
    const raw = i.contact_value;
    rows.push({
      kind: 'inquiry',
      id: i.id,
      channel: i.channel,
      status: 'open',
      customerId: i.customer_id,
      customerName: i.customer?.full_name ?? i.contact_name ?? null,
      contact: raw ? (open ? raw : maskContactValue('phone', raw)) : null,
      contactMasked: Boolean(raw) && !open,
      requirementId: i.requirement_id,
      listing: i.listing ? { id: i.listing.id, title: i.listing.title } : null,
      cityId,
      subCityId,
      createdAt: i.created_at,
      ageMinutes: Math.max(0, Math.round((now.getTime() - i.created_at.getTime()) / 60_000)),
      sla: getIntakeSlaState({ kind: 'inquiry', createdAt: i.created_at, expiresAt: i.expires_at }, { slaMinutes, now }),
      awaitingAdvisor: false,
      // The requirement this inquiry already belongs to does not make them a
      // returning customer; a second one does.
      returning: (i.customer?._count.requirements ?? 0) > (i.requirement_id ? 1 : 0),
      href: `/admin/intake/inquiries/${i.id}`,
    });
  }

  for (const r of requirements) {
    const scope: ResourceScope = {
      cityId: r.city_id,
      subCityId: r.primary_sub_city_id,
      currentAdvisorId: r.current_advisor_id,
      requirementStatus: r.status,
      customerProfileId: r.customer.profile_id,
    };
    const open = can(actor, 'customer.read', scope);
    const phone = r.customer.contacts[0]?.value ?? null;
    rows.push({
      kind: 'requirement',
      id: r.id,
      channel: null,
      status: r.status,
      customerId: r.customer.id,
      customerName: r.customer.full_name,
      contact: phone ? (open ? phone : maskContactValue('phone', phone)) : null,
      contactMasked: Boolean(phone) && !open,
      requirementId: r.id,
      listing: null,
      cityId: r.city_id,
      subCityId: r.primary_sub_city_id,
      createdAt: r.created_at,
      ageMinutes: Math.max(0, Math.round((now.getTime() - r.created_at.getTime()) / 60_000)),
      sla: getIntakeSlaState({ kind: 'requirement', createdAt: r.created_at }, { slaMinutes, now }),
      awaitingAdvisor: isAwaitingAdvisor({
        status: r.status,
        qualifiedAt: r.qualified_at,
        currentAdvisorId: r.current_advisor_id,
      }),
      returning: r.customer._count.requirements > 1,
      href: `/admin/requirements/${r.id}`,
    });
  }

  rows.sort((a, b) => {
    const bySla = SLA_WEIGHT[a.sla] - SLA_WEIGHT[b.sla];
    if (bySla !== 0) return bySla;
    // An inquiry's window closes; a requirement's does not.
    if (a.kind !== b.kind) return a.kind === 'inquiry' ? -1 : 1;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  return rows;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export interface IntakeDashboard {
  /** Unhandled, unexpired inquiries in scope. */
  openInquiries: number;
  newRequirements: number;
  qualifying: number;
  /** Rows of either kind whose SLA state is `breached`. */
  overdue: number;
  /** Qualified, and no advisor could be assigned — `qualifyRequirement`'s visible failure. */
  noAdvisorAvailable: number;
  /** Follow-ups assigned to this actor that are due now or overdue. */
  followUpsDue: number;
  /** Requirements this actor is working: they captured them, or they are qualifying them. */
  myActiveIntake: number;
  slaMinutes: number;
}

/**
 * The counts the intake screen opens with.
 *
 * `overdue` is counted from the same derivation the inbox renders, over the same
 * scoped rows, rather than from a second SQL predicate — a dashboard that
 * disagreed with the list underneath it is worse than no dashboard. That costs
 * one pass over the capped row set, which is why the inbox query is the thing
 * being reused rather than re-expressed.
 */
export async function getIntakeDashboard(actor: Actor, db: Db = prisma): Promise<IntakeDashboard> {
  assertCouldAct(actor, 'requirement.read');

  const now = new Date();
  const rows = await collectIntakeRows(actor, {}, db);
  const slaMinutes = await intakeSlaMinutes(db);
  const scopeWhere = requirementScopeWhere(actor);

  const [myActiveIntake, followUpsDue] = await Promise.all([
    db.propertyRequirement.count({
      where: {
        status: { in: [...INTAKE_STATUSES] },
        OR: [{ created_by_id: actor.id }, { qualified_by_id: actor.id }],
        AND: [scopeWhere],
      },
    }),
    db.followUp.count({
      where: { assigned_to_id: actor.id, status: 'scheduled', due_at: { lte: now } },
    }),
  ]);

  return {
    openInquiries: rows.filter((r) => r.kind === 'inquiry').length,
    newRequirements: rows.filter((r) => r.kind === 'requirement' && r.status === 'new').length,
    qualifying: rows.filter((r) => r.kind === 'requirement' && r.status === 'qualifying').length,
    overdue: rows.filter((r) => r.sla === 'breached').length,
    noAdvisorAvailable: rows.filter((r) => r.awaitingAdvisor).length,
    followUpsDue,
    myActiveIntake,
    slaMinutes,
  };
}

// ---------------------------------------------------------------------------
// Sub-city options
// ---------------------------------------------------------------------------

export interface IntakeSubCity {
  id: string;
  name: string;
  city: string;
}

/**
 * The sub-cities an actor can narrow the inbox by: exactly the ones whose rows
 * the scope fragments above would let them see.
 *
 * `getCallCenterSubCities` answered the same question from
 * `intake_city_assignments` for one role. This takes the `Actor`'s own
 * `cityIds`, so it is right for every role the inbox admits without a second
 * table lookup, and an agent filtering by a place they do not serve is never
 * offered the option — an empty queue there would read as "nothing today"
 * rather than as a scoping rule.
 */
export async function listIntakeSubCities(actor: Actor, db: Db = prisma): Promise<IntakeSubCity[]> {
  assertCouldAct(actor, 'requirement.read');

  const where =
    actor.role === 'super_admin'
      ? {}
      : actor.role === 'subcity_admin' || actor.role === 'advisor'
        ? { id: { in: [...(actor.subCityIds ?? [])] } }
        : { city_id: { in: [...(actor.cityIds ?? [])] } };

  const rows = await db.subCity.findMany({
    where: { is_active: true, ...where },
    orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
    select: { id: true, name: true, city: { select: { name: true } } },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, city: r.city.name }));
}
