'use server';

import { prisma, type Prisma } from '@Gezalink/database';

import { ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

/**
 * Interactions history (Phase 6 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 6, scope item 1).
 *
 * A UNION-SHAPED READ, not a table. §2.8 rejected a generic CRM `Activity` table
 * twice over (Sep-22, Sep-23 audits); this is the same "read, don't build"
 * posture `getCustomerCaseSummary` already applies to a customer's own history
 * (Phase 2) and `getUnifiedInboxRows` applies to the open-queue view (Phase 2) —
 * aimed here at "everything that happened," filterable, across every party a
 * call-center interaction can be with.
 *
 * FIVE SOURCES, EACH READ FOR ITS OWN FK COLUMNS. AuditLog carries actor_id and
 * a free-text note for every one of these events already (see
 * getCallCenterRecentActivity in call-center-dashboard.ts, which this file
 * deliberately does NOT replace — that one is "my shift, today"; this one is
 * "everything, filterable"), but AuditLog's entity_id is a bare, untyped
 * pointer — it cannot be filtered by customer, lead or property without first
 * resolving the entity it names. `ContactAttempt`, `CallCenterOnBehalfAction`,
 * `OfferAdvisorAction` and `Callback` each already carry those FKs directly, so
 * they are queried straight off their own tables. `ListerVerificationTask`
 * (which tracks a whole CHASE, not one dial) is the one exception: the plan
 * asks for its individual ATTEMPTS, which live only as AuditLog rows
 * (`entity_type: 'lister_verification_task'`, written by
 * logListerVerificationAttempt) — those are joined back to their task for
 * listing/lister/lead context in a second, batched query, the same
 * batch-don't-N+1 shape getCallCenterRecentActivity already uses to resolve
 * actor names.
 *
 * BOUNDED READS, NOT TRUE PAGINATION. Every source caps at SOURCE_CAP, newest
 * first — the same trade-off getUnifiedInboxRows documents for its own five
 * sources (a keyset cursor spanning five heterogeneous id spaces isn't worth it
 * for a screen whose job is "the recent record," not an exhaustive export).
 */

const ROLES = ['super_admin', 'call_center_agent', 'advisor'];

export type InteractionKind = 'attempt' | 'callback' | 'on_behalf' | 'advisor_action' | 'lister_chase';

export interface InteractionRow {
  id: string;
  kind: InteractionKind;
  at: Date;
  /** The named party this row is about — null for a lister-chase attempt,
   *  whose party is the lister named in `subject`, not a CustomerIdentity. */
  customer: string | null;
  agent: string | null;
  outcome: string;
  subject: string;
  note: string | null;
  lead_id: string | null;
  property: { id: string; title: string } | null;
  href: string;
}

export interface InteractionFilters {
  customerIdentityId?: string;
  agentId?: string;
  from?: string | Date;
  to?: string | Date;
  kind?: InteractionKind;
  outcome?: string;
  leadId?: string;
  propertyId?: string;
}

export interface InteractionsResult {
  rows: InteractionRow[];
  nextCursor: string | null;
}

const SOURCE_CAP = 200;

function dateRange(filters: InteractionFilters): { gte?: Date; lte?: Date } | undefined {
  const from = filters.from ? new Date(filters.from) : null;
  const to = filters.to ? new Date(filters.to) : null;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) return undefined;
  if (!from && !to) return undefined;
  return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
}

function matchesOutcome(row: InteractionRow, outcome?: string): boolean {
  if (!outcome) return true;
  return row.outcome.toLowerCase().includes(outcome.trim().toLowerCase());
}

async function cityIdsForActor(actor: { id: string; role: string }): Promise<string[] | null> {
  if (actor.role !== 'call_center_agent') return null;
  const rows = await prisma.callCenterAssignment.findMany({
    where: { profile_id: actor.id },
    select: { city_id: true },
  });
  return rows.map((r) => r.city_id);
}

// ── Per-source fetchers ──────────────────────────────────────────────────────

async function fetchAttempts(
  cityIds: string[] | null,
  filters: InteractionFilters,
): Promise<InteractionRow[]> {
  const where: Prisma.ContactAttemptWhereInput = {
    ...(cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {}),
    ...(filters.customerIdentityId ? { customer_identity_id: filters.customerIdentityId } : {}),
    ...(filters.agentId ? { converted_by_id: filters.agentId } : {}),
    ...(filters.leadId ? { converted_lead_id: filters.leadId } : {}),
    ...(filters.propertyId ? { listing_id: filters.propertyId } : {}),
    ...(dateRange(filters) ? { created_at: dateRange(filters) } : {}),
  };

  const rows = await prisma.contactAttempt.findMany({
    where,
    orderBy: { created_at: 'desc' },
    take: SOURCE_CAP,
    select: {
      id: true, status: true, created_at: true, converted_lead_id: true, prospect_contact: true,
      // converted_by_id is a SQL-only FK (no Prisma relation — see the model's
      // own comment), so agent names are resolved in a second batched lookup
      // below, the same shape getCallCenterRecentActivity uses for actor_id.
      converted_by_id: true,
      listing: { select: { id: true, title: true } },
      customer_identity: {
        select: {
          profile: { select: { full_name: true } },
          contact_points: { select: { value: true }, take: 1, orderBy: { created_at: 'asc' } },
        },
      },
    },
  });

  const agentIds = [...new Set(rows.map((r) => r.converted_by_id).filter((id): id is string => !!id))];
  const agents = agentIds.length
    ? await prisma.profile.findMany({ where: { id: { in: agentIds } }, select: { id: true, full_name: true } })
    : [];
  const agentNameById = new Map(agents.map((a) => [a.id, a.full_name]));

  return rows.map((r) => ({
    id: r.id,
    kind: 'attempt' as const,
    at: r.created_at,
    customer: r.customer_identity?.profile?.full_name ?? r.customer_identity?.contact_points[0]?.value ?? r.prospect_contact ?? null,
    agent: r.converted_by_id ? (agentNameById.get(r.converted_by_id) ?? null) : null,
    outcome: r.status,
    subject: r.listing.title,
    note: null,
    lead_id: r.converted_lead_id,
    property: r.listing,
    href: `/admin/call-center/${r.id}`,
  }));
}

async function fetchCallbacks(
  actor: { id: string; role: string },
  filters: InteractionFilters,
): Promise<InteractionRow[]> {
  // Assigned, not pooled (callbacks.ts) — a call_center_agent sees their own
  // promises here too; city scoping doesn't apply to a row that was never
  // city-pooled in the first place.
  const scope = actor.role === 'super_admin' ? {} : { assigned_to_id: actor.id };
  const where: Prisma.CallbackWhereInput = {
    ...scope,
    ...(filters.customerIdentityId ? { customer_identity_id: filters.customerIdentityId } : {}),
    ...(filters.agentId ? { assigned_to_id: filters.agentId } : {}),
    ...(filters.leadId ? { lead_id: filters.leadId } : {}),
    ...(filters.propertyId ? { listing_id: filters.propertyId } : {}),
    ...(dateRange(filters) ? { created_at: dateRange(filters) } : {}),
  };

  const rows = await prisma.callback.findMany({
    where,
    orderBy: { created_at: 'desc' },
    take: SOURCE_CAP,
    select: {
      id: true, reason: true, status: true, notes: true, created_at: true,
      lead_id: true, listing_id: true,
      assigned_to: { select: { full_name: true } },
      customer_identity: {
        select: {
          profile: { select: { full_name: true } },
          contact_points: { select: { value: true }, take: 1, orderBy: { created_at: 'asc' } },
        },
      },
      lead: { select: { listing: { select: { title: true } } } },
      listing: { select: { id: true, title: true } },
      contact_attempt: { select: { listing: { select: { title: true } } } },
      property_request: { select: { id: true } },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    kind: 'callback' as const,
    at: r.created_at,
    customer: r.customer_identity.profile?.full_name ?? r.customer_identity.contact_points[0]?.value ?? null,
    agent: r.assigned_to?.full_name ?? null,
    outcome: r.status,
    subject: r.lead?.listing.title ?? r.listing?.title ?? r.contact_attempt?.listing.title ?? (r.property_request ? 'Find-me brief' : 'Callback'),
    note: r.notes,
    lead_id: r.lead_id,
    property: r.listing,
    href: '/admin/call-center/callbacks',
  }));
}

async function fetchOnBehalf(
  cityIds: string[] | null,
  filters: InteractionFilters,
  customerProfileId: string | null | undefined,
): Promise<InteractionRow[]> {
  if (filters.customerIdentityId && !customerProfileId) return [];
  const listingCityScope = cityIds !== null ? { sub_city: { city_id: { in: cityIds } } } : undefined;
  // Two independent OR clauses (city scope, property filter) — combined via AND
  // rather than two spread `OR` keys, which would collide (object spread keeps
  // only the LAST `OR`, silently dropping the city scope when both apply).
  const and: Prisma.CallCenterOnBehalfActionWhereInput[] = [];
  if (listingCityScope) and.push({ OR: [{ listing: listingCityScope }, { offer: { listing: listingCityScope } }] });
  if (filters.propertyId) and.push({ OR: [{ listing_id: filters.propertyId }, { offer: { listing_id: filters.propertyId } }] });
  const where: Prisma.CallCenterOnBehalfActionWhereInput = {
    ...(and.length ? { AND: and } : {}),
    ...(filters.agentId ? { agent_id: filters.agentId } : {}),
    ...(customerProfileId ? { offer: { tenant_id: customerProfileId } } : {}),
    ...(filters.leadId ? { offer: { lead_id: filters.leadId } } : {}),
    ...(dateRange(filters) ? { created_at: dateRange(filters) } : {}),
  };

  const rows = await prisma.callCenterOnBehalfAction.findMany({
    where,
    orderBy: { created_at: 'desc' },
    take: SOURCE_CAP,
    select: {
      id: true, action_type: true, on_behalf_of: true, call_outcome: true, verbal_consent_note: true, created_at: true,
      agent: { select: { full_name: true } },
      listing: { select: { id: true, title: true } },
      offer: {
        select: {
          lead_id: true,
          listing: { select: { id: true, title: true } },
          tenant: { select: { full_name: true } },
        },
      },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    kind: 'on_behalf' as const,
    at: r.created_at,
    customer: r.offer?.tenant.full_name ?? null,
    agent: r.agent?.full_name ?? null,
    outcome: r.call_outcome,
    subject: `${(r.listing ?? r.offer?.listing)?.title ?? 'Listing'} — ${r.action_type.replace(/_/g, ' ')} (on behalf of ${r.on_behalf_of})`,
    note: r.verbal_consent_note,
    lead_id: r.offer?.lead_id ?? null,
    property: r.listing ?? r.offer?.listing ?? null,
    href: '/admin/call-center/offers',
  }));
}

async function fetchAdvisorActions(
  cityIds: string[] | null,
  filters: InteractionFilters,
  customerProfileId: string | null | undefined,
): Promise<InteractionRow[]> {
  if (filters.customerIdentityId && !customerProfileId) return [];
  const where: Prisma.OfferAdvisorActionWhereInput = {
    ...(cityIds !== null ? { offer: { listing: { sub_city: { city_id: { in: cityIds } } } } } : {}),
    ...(filters.agentId ? { advisor_id: filters.agentId } : {}),
    ...(customerProfileId ? { offer: { tenant_id: customerProfileId } } : {}),
    ...(filters.leadId ? { offer: { lead_id: filters.leadId } } : {}),
    ...(filters.propertyId ? { offer: { listing_id: filters.propertyId } } : {}),
    ...(dateRange(filters) ? { created_at: dateRange(filters) } : {}),
  };

  const rows = await prisma.offerAdvisorAction.findMany({
    where,
    orderBy: { created_at: 'desc' },
    take: SOURCE_CAP,
    select: {
      id: true, type: true, note: true, created_at: true,
      advisor: { select: { full_name: true } },
      offer: {
        select: {
          lead_id: true,
          listing: { select: { id: true, title: true } },
          tenant: { select: { full_name: true } },
        },
      },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    kind: 'advisor_action' as const,
    at: r.created_at,
    customer: r.offer.tenant.full_name,
    agent: r.advisor?.full_name ?? null,
    outcome: r.type,
    subject: r.offer.listing.title,
    note: r.note,
    lead_id: r.offer.lead_id,
    property: r.offer.listing,
    href: '/admin/call-center/offers',
  }));
}

/**
 * The one source NOT read straight off its own table — see the file header.
 * `ListerVerificationTask` tracks a whole chase; its individual dials are
 * AuditLog rows. Step 1 finds candidate tasks (scoped, filtered), step 2 finds
 * their attempt rows — the same batch-not-N+1 shape
 * getCallCenterRecentActivity uses for actor names.
 */
async function fetchListerChases(
  cityIds: string[] | null,
  filters: InteractionFilters,
): Promise<InteractionRow[]> {
  // The party being chased is the LISTER, never a CustomerIdentity — a customer
  // filter can never match this kind.
  if (filters.customerIdentityId) return [];

  const taskWhere: Prisma.ListerVerificationTaskWhereInput = {
    ...(cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {}),
    ...(filters.leadId ? { lead_id: filters.leadId } : {}),
    ...(filters.propertyId ? { listing_id: filters.propertyId } : {}),
  };

  const tasks = await prisma.listerVerificationTask.findMany({
    where: taskWhere,
    orderBy: { created_at: 'desc' },
    take: SOURCE_CAP,
    select: {
      id: true, lead_id: true,
      listing: {
        select: {
          id: true, title: true,
          owner: { select: { full_name: true } },
          local_broker: { select: { profile: { select: { full_name: true } } } },
        },
      },
    },
  });
  if (tasks.length === 0) return [];

  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const auditWhere: Prisma.AuditLogWhereInput = {
    action: 'status_change',
    entity_type: 'lister_verification_task',
    entity_id: { in: tasks.map((t) => t.id) },
    ...(filters.agentId ? { actor_id: filters.agentId } : {}),
    ...(dateRange(filters) ? { created_at: dateRange(filters) } : {}),
  };

  const attempts = await prisma.auditLog.findMany({
    where: auditWhere,
    orderBy: { created_at: 'desc' },
    take: SOURCE_CAP,
    select: { id: true, entity_id: true, actor_id: true, note: true, new_value: true, created_at: true },
  });
  if (attempts.length === 0) return [];

  const actorIds = [...new Set(attempts.map((a) => a.actor_id).filter((id): id is string => !!id))];
  const actors = actorIds.length
    ? await prisma.profile.findMany({ where: { id: { in: actorIds } }, select: { id: true, full_name: true } })
    : [];
  const nameById = new Map(actors.map((a) => [a.id, a.full_name]));

  return attempts
    .map((a) => {
      const task = taskById.get(a.entity_id);
      if (!task) return null;
      const lister = (task.listing.local_broker?.profile ?? task.listing.owner)?.full_name ?? null;
      const disposition = (a.new_value as { call_disposition?: string } | null)?.call_disposition ?? 'logged';
      const row: InteractionRow = {
        id: a.id,
        kind: 'lister_chase',
        at: a.created_at,
        customer: lister,
        agent: a.actor_id ? (nameById.get(a.actor_id) ?? null) : null,
        outcome: disposition,
        subject: task.listing.title,
        note: a.note,
        lead_id: task.lead_id,
        property: { id: task.listing.id, title: task.listing.title },
        href: `/admin/call-center/lister-verification#lister-row-${task.id}`,
      };
      return row;
    })
    .filter((r): r is InteractionRow => r !== null);
}

// ── Entry point ───────────────────────────────────────────────────────────

export async function getCallCenterInteractions(
  filters?: InteractionFilters,
  opts?: { cursor?: string; pageSize?: number },
): Promise<ServerActionResult<InteractionsResult>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) return err('UNAUTHORIZED', 'Call Center only.');

  const f = filters ?? {};
  const pageSize = Math.min(Math.max(opts?.pageSize ?? 30, 1), 100);
  const offset = Math.max(parseInt(opts?.cursor ?? '0', 10) || 0, 0);

  try {
    const cityIds = await cityIdsForActor(actor);

    // Resolve the customer filter's underlying Profile ONCE — offer-based
    // sources (on_behalf, advisor_action) reach a customer through
    // Offer.tenant_id, never through CustomerIdentity directly. A guest
    // identity with no Profile yet correctly contributes zero rows to those
    // two sources (matches getCustomerCaseSummary's own "no account, no
    // offers" rule).
    let customerProfileId: string | null | undefined;
    if (f.customerIdentityId) {
      const identity = await prisma.customerIdentity.findUnique({
        where: { id: f.customerIdentityId },
        select: { profile_id: true },
      });
      if (!identity) return ok({ rows: [], nextCursor: null });
      customerProfileId = identity.profile_id;
    }

    const wanted = (k: InteractionKind) => !f.kind || f.kind === k;

    const [attempts, callbacks, onBehalf, advisorActions, listerChases] = await Promise.all([
      wanted('attempt') ? fetchAttempts(cityIds, f) : Promise.resolve([]),
      wanted('callback') ? fetchCallbacks(actor, f) : Promise.resolve([]),
      wanted('on_behalf') ? fetchOnBehalf(cityIds, f, customerProfileId) : Promise.resolve([]),
      wanted('advisor_action') ? fetchAdvisorActions(cityIds, f, customerProfileId) : Promise.resolve([]),
      wanted('lister_chase') ? fetchListerChases(cityIds, f) : Promise.resolve([]),
    ]);

    const merged = [...attempts, ...callbacks, ...onBehalf, ...advisorActions, ...listerChases]
      .filter((r) => matchesOutcome(r, f.outcome))
      .sort((a, b) => b.at.getTime() - a.at.getTime());

    const page = merged.slice(offset, offset + pageSize);
    const nextCursor = offset + pageSize < merged.length ? String(offset + pageSize) : null;

    return ok({ rows: page, nextCursor });
  } catch (e) {
    console.error('[getCallCenterInteractions]', e);
    return err('INTERNAL', 'Failed to load interaction history.');
  }
}

// ── Agent filter options ─────────────────────────────────────────────────

export interface InteractionAgentOption {
  id: string;
  name: string;
}

/**
 * Who can populate the Agent filter. `super_admin` gets every call-center
 * agent and advisor platform-wide (oversight); a `call_center_agent` gets
 * their teammates sharing at least one assigned city, plus themselves — the
 * same city-sharing notion `getCallCenterSubCities` applies to sub-cities.
 * `advisor` gets only themselves: this file's `/interactions` route is read
 * for their own case history, not team oversight.
 */
export async function getInteractionAgentOptions(): Promise<ServerActionResult<InteractionAgentOption[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) return err('UNAUTHORIZED', 'Call Center only.');

  if (actor.role === 'advisor') {
    return ok([{ id: actor.id, name: actor.full_name }]);
  }

  if (actor.role === 'super_admin') {
    const rows = await prisma.profile.findMany({
      where: { role: { in: ['call_center_agent', 'advisor'] } },
      select: { id: true, full_name: true },
      orderBy: { full_name: 'asc' },
    });
    return ok(rows.map((r) => ({ id: r.id, name: r.full_name })));
  }

  // CallCenterAssignment.profile_id is a soft FK (SQL-only, no Prisma relation
  // — see the model's own comment), so "my teammates" is resolved as a plain
  // id list first, the same shape cityIdsForActor already uses for cities.
  const cityIds = await cityIdsForActor(actor);
  const teammateIds = cityIds && cityIds.length
    ? [
        ...new Set(
          (await prisma.callCenterAssignment.findMany({
            where: { city_id: { in: cityIds } },
            select: { profile_id: true },
          })).map((a) => a.profile_id),
        ),
      ]
    : [actor.id];

  const rows = await prisma.profile.findMany({
    where: { role: 'call_center_agent', id: { in: teammateIds } },
    select: { id: true, full_name: true },
    orderBy: { full_name: 'asc' },
  });
  return ok(rows.map((r) => ({ id: r.id, name: r.full_name })));
}
