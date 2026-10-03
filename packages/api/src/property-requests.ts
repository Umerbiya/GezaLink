'use server';

import crypto from 'node:crypto';
import { prisma, type Prisma, type PropertyType } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { assertActiveAssignment } from './session-security';
import { resolveOwningAdvisorId } from './advisor-ownership';
import { resolveCarriedQualification, resolveCustomerIdentity } from './customer-identity';
import { buildContactKeys } from './customer-identity-keys';
import {
  describeRequirement, requirementFromSearchFilters, requirementIsEmpty,
  type PropertyRequirement,
} from './domain/requirement-criteria';
import { buildWhere, type SearchFilters } from './public/search';
import { closeLead } from './availability';
import { requestAgingCutoff } from './call-center-sla';

/**
 * Call Center — Find-Me-Property request queue and match-to-lead (Phase 4,
 * third-order review §10 / §17 Phase 4; first audit stage C3).
 *
 * The third intake channel, alongside contact-attempts.ts (Path A) and the offer
 * pipeline (Path B). A PropertyRequest is a listing-less standing brief: the
 * customer told us what they want, and an agent's job is to FIND the listing. The
 * moment they do, matchPropertyRequestToLead creates an ordinary Lead
 * (source = find_me) and the existing qualify → availability → showing → close
 * pipeline takes over completely unchanged.
 *
 * SCOPING. contact-attempts.ts scopes an agent's queue by city THROUGH the
 * listing relation. These rows have no listing, which is precisely why
 * property_requests carries its own denormalized city_id — every scope clause
 * below reads that column directly.
 */

async function ensureCallCenter() {
  const { data: profile } = await getMyProfile();
  if (!profile || !['super_admin', 'call_center_agent'].includes(profile.role)) return null;
  return profile;
}

/** Cities this actor serves: null = all (super_admin); array = the agent's assignments. */
async function callCenterCityIds(profile: { id: string; role: string }): Promise<string[] | null> {
  if (profile.role === 'super_admin') return null;
  const rows = await prisma.callCenterAssignment.findMany({
    where: { profile_id: profile.id },
    select: { city_id: true },
  });
  return rows.map((r) => r.city_id);
}

/**
 * Scope clause over the request's OWN city_id.
 *
 * A request with a null city_id (the customer named no sub-city) is deliberately
 * visible to every agent rather than to none: an unlocated brief still has to be
 * worked by somebody, and hiding it would let it rot in the queue forever. It is
 * the one row type where "no city" means "anyone's", not "nobody's".
 */
function cityScopeClause(cityIds: string[] | null): Prisma.PropertyRequestWhereInput {
  if (cityIds === null) return {};
  return { OR: [{ city_id: { in: cityIds } }, { city_id: null }] };
}

/**
 * Operator-chosen narrowing (Phase 6, C5.3), the same two axes the contact-attempt
 * queue gained. The shapes differ because the rows do: an attempt hangs off ONE
 * listing with one sub-city and one property type, while a brief states a sub-city
 * preference and a LIST of acceptable types — so the type filter asks "does this
 * brief accept any of these", via `hasSome`, not "is it this one".
 *
 * A brief with no stated sub-city stays visible under a sub-city filter, for the
 * same reason cityScopeClause keeps it visible to every agent: an unlocated brief
 * that nobody's filter can reach is a brief that rots. The same goes for a brief
 * that named no property type.
 */
export interface PropertyRequestFilters {
  subCityIds?: string[];
  propertyTypes?: PropertyType[];
}

function requirementFilterClause(filters?: PropertyRequestFilters): Prisma.PropertyRequestWhereInput {
  const and: Prisma.PropertyRequestWhereInput[] = [];
  if (filters?.subCityIds?.length) {
    and.push({ OR: [{ sub_city_id: { in: filters.subCityIds } }, { sub_city_id: null }] });
  }
  if (filters?.propertyTypes?.length) {
    and.push({ OR: [{ property_types: { hasSome: filters.propertyTypes } }, { property_types: { isEmpty: true } }] });
  }
  return and.length ? { AND: and } : {};
}

/** Short, non-reversible tenant tag for the queue (never the raw phone) — same as contact-attempts.ts. */
function tenantTag(seed: string | null): string {
  if (!seed) return 'GUEST';
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 6).toUpperCase();
}

/** Re-assemble the typed columns back into the shared requirement shape. */
function toRequirement(r: {
  purpose: string | null;
  property_types: string[];
  sub_city_id: string | null;
  budget_min: Prisma.Decimal | null;
  budget_max: Prisma.Decimal | null;
  bedrooms_min: number | null;
  bathrooms_min: number | null;
  area_min: number | null;
  area_max: number | null;
}): PropertyRequirement {
  return {
    purpose: (r.purpose as PropertyRequirement['purpose']) ?? null,
    property_types: r.property_types as PropertyRequirement['property_types'],
    sub_city_id: r.sub_city_id,
    budget_min: r.budget_min ? Number(r.budget_min) : null,
    budget_max: r.budget_max ? Number(r.budget_max) : null,
    bedrooms_min: r.bedrooms_min,
    bathrooms_min: r.bathrooms_min,
    area_min: r.area_min,
    area_max: r.area_max,
  };
}

export interface PropertyRequestRow {
  id: string;
  created_at: Date;
  status: string;
  tenant_tag: string;
  summary: string;
  sub_city: string | null;
  city: string | null;
  has_notes: boolean;
  customer_identity_id: string | null;
}

/**
 * Which slice of the queue to show. Each value corresponds 1:1 to a stat tile, so
 * the number on a tile is always exactly what clicking it lists — the contract
 * StatTile's own header states.
 */
export type PropertyRequestView = 'open' | 'aging' | 'matched_today';

function viewClause(view: PropertyRequestView): Prisma.PropertyRequestWhereInput {
  // With no expiry, "waiting too long" is the only starvation signal — the
  // threshold itself now lives in call-center-sla.ts (Phase 5).
  const dayAgo = requestAgingCutoff();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  switch (view) {
    case 'aging':
      return { status: 'pending', created_at: { lt: dayAgo } };
    case 'matched_today':
      return { status: 'matched', matched_at: { gte: startOfToday } };
    default:
      return { status: 'pending' };
  }
}

export async function getPendingPropertyRequests(filters?: PropertyRequestFilters & {
  cursor?: string;
  pageSize?: number;
  view?: PropertyRequestView;
}): Promise<{ data: PropertyRequestRow[] | null; nextCursor: string | null; error: ReturnType<typeof appError> | null }> {
  const actor = await ensureCallCenter();
  if (!actor) return { data: null, nextCursor: null, error: appError('UNAUTHORIZED', 'Call Center only.') };

  const pageSize = Math.min(Math.max(filters?.pageSize ?? 30, 1), 100);
  const cityIds = await callCenterCityIds(actor);
  const view = filters?.view ?? 'open';

  const rows = await prisma.propertyRequest.findMany({
    where: { ...viewClause(view), ...cityScopeClause(cityIds), ...requirementFilterClause(filters) },
    // Oldest first for open work, unlike the contact-attempt queue. That queue
    // sorts newest-first because its rows EXPIRE in two hours, so the freshest is
    // the most urgent. A brief never expires, so the oldest is the one that has
    // been waiting longest — sorting it last is how a request silently starves.
    // The already-matched view is a review list, not a work queue, so it reads
    // newest-first like every other history.
    orderBy:
      view === 'matched_today'
        ? [{ matched_at: 'desc' }, { id: 'desc' }]
        : [{ created_at: 'asc' }, { id: 'asc' }],
    take: pageSize,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, created_at: true, status: true, notes: true,
      prospect_contact: true, device_id: true, authenticated_prospect_id: true,
      customer_identity_id: true,
      purpose: true, property_types: true, sub_city_id: true,
      budget_min: true, budget_max: true, bedrooms_min: true, bathrooms_min: true,
      area_min: true, area_max: true,
      move_in_from: true, move_in_to: true, occupant_count: true,
      sub_city: { select: { name: true, city: { select: { name: true } } } },
    },
  });

  const data: PropertyRequestRow[] = rows.map((r) => ({
    id: r.id,
    created_at: r.created_at,
    status: r.status,
    tenant_tag: tenantTag(r.authenticated_prospect_id ?? r.prospect_contact ?? r.device_id),
    summary: describeRequirement(toRequirement(r), {
      subCityName: r.sub_city?.name ?? null,
      moveInFrom: r.move_in_from,
      moveInTo: r.move_in_to,
      occupantCount: r.occupant_count,
    }),
    sub_city: r.sub_city?.name ?? null,
    city: r.sub_city?.city.name ?? null,
    has_notes: !!r.notes,
    customer_identity_id: r.customer_identity_id,
  }));

  return { data, nextCursor: rows.length === pageSize ? rows[rows.length - 1].id : null, error: null };
}

export interface PropertyRequestStats {
  pending: number;
  /** Waiting more than 24h — the starvation signal a no-expiry queue needs instead of a countdown. */
  agingOver24h: number;
  matchedToday: number;
}

export async function getPropertyRequestStats(
  filters?: PropertyRequestFilters,
): Promise<{ data: PropertyRequestStats | null; error: ReturnType<typeof appError> | null }> {
  const actor = await ensureCallCenter();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Call Center only.') };

  const cityIds = await callCenterCityIds(actor);
  // The operator's narrowing applies to the tiles as well as the list, for the
  // same reason it does on the attempts queue: each tile IS the filter button for
  // the slice it counts.
  const scope = { ...cityScopeClause(cityIds), ...requirementFilterClause(filters) };

  // Counted through the SAME viewClause the queue filters by, so a tile's number
  // and the list it opens can never disagree.
  const [pending, agingOver24h, matchedToday] = await Promise.all([
    prisma.propertyRequest.count({ where: { ...viewClause('open'), ...scope } }),
    prisma.propertyRequest.count({ where: { ...viewClause('aging'), ...scope } }),
    prisma.propertyRequest.count({ where: { ...viewClause('matched_today'), ...scope } }),
  ]);

  return { data: { pending, agingOver24h, matchedToday }, error: null };
}

export interface SuggestedListing {
  id: string;
  title: string;
  price: string;
  property_type: string;
  purpose: string;
  bedrooms: number;
  bathrooms: number;
  sub_city: string;
  city: string;
  is_high_value: boolean;
  thumbnail: { storage_url: string; watermarked_url: string | null } | null;
}

export interface PropertyRequestDetail {
  id: string;
  status: string;
  created_at: Date;
  tenant_tag: string;
  prospect_name: string | null;
  prospect_contact: string | null;
  customer_identity_id: string | null;
  /** Whether this customer has any other case — drives the customer-360 link. */
  customer_has_history: boolean;
  summary: string;
  requirement: PropertyRequirement;
  sub_city: string | null;
  city: string | null;
  move_in_from: Date | null;
  move_in_to: Date | null;
  occupant_count: number | null;
  notes: string | null;
  saved_search_name: string | null;
  matched_lead_id: string | null;
  closed_reason: string | null;
  /**
   * Listings matching the stored requirement, newest first. Built with the SAME
   * buildWhere() predicate the public search and the saved-search cron use — the
   * direct payoff of extracting the requirement into typed columns at write time
   * (§10): no JSON parsing, and one definition of "matches".
   */
  suggested_listings: SuggestedListing[];
}

export async function getPropertyRequestDetail(id: string): Promise<ServerActionResult<PropertyRequestDetail>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');

  const r = await prisma.propertyRequest.findUnique({
    where: { id },
    select: {
      id: true, status: true, created_at: true, notes: true,
      prospect_name: true, prospect_contact: true, device_id: true,
      authenticated_prospect_id: true, customer_identity_id: true,
      purpose: true, property_types: true, sub_city_id: true, city_id: true,
      budget_min: true, budget_max: true, bedrooms_min: true, bathrooms_min: true,
      area_min: true, area_max: true,
      move_in_from: true, move_in_to: true, occupant_count: true,
      matched_lead_id: true, closed_reason: true,
      sub_city: { select: { name: true, city: { select: { name: true } } } },
      saved_search: { select: { name: true } },
    },
  });
  if (!r) return err('NOT_FOUND', 'Request not found.');

  const cityIds = await callCenterCityIds(actor);
  if (cityIds !== null && r.city_id !== null && !cityIds.includes(r.city_id)) {
    return err('NOT_FOUND', 'Request not found.');
  }

  const requirement = toRequirement(r);

  // Suggestions. A request that named nothing concrete gets none rather than the
  // newest listings platform-wide, which would read as "these match" when they
  // don't — the agent reads the customer's own notes and searches manually.
  const filters: SearchFilters = {
    ...(requirement.purpose ? { purpose: requirement.purpose } : {}),
    ...(requirement.property_types.length
      ? { property_type: requirement.property_types as SearchFilters['property_type'] }
      : {}),
    ...(requirement.sub_city_id ? { sub_city_id: requirement.sub_city_id } : {}),
    ...(requirement.budget_min != null ? { min_price: requirement.budget_min } : {}),
    ...(requirement.budget_max != null ? { max_price: requirement.budget_max } : {}),
    ...(requirement.bedrooms_min != null ? { bedrooms: requirement.bedrooms_min } : {}),
    ...(requirement.bathrooms_min != null ? { bathrooms: requirement.bathrooms_min } : {}),
    ...(requirement.area_min != null ? { min_area: requirement.area_min } : {}),
    ...(requirement.area_max != null ? { max_area: requirement.area_max } : {}),
  };

  const suggestions = Object.keys(filters).length
    ? await prisma.listing.findMany({
        where: buildWhere(filters, false),
        orderBy: { activated_at: 'desc' },
        take: 10,
        select: {
          id: true, title: true, price: true, property_type: true, purpose: true,
          is_high_value: true,
          // Bedrooms/bathrooms live on the 1-1 metadata row, not the listing —
          // same place searchListings reads them from.
          property_metadata: { select: { bedrooms: true, bathrooms: true } },
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          media: { where: { is_primary: true }, select: { storage_url: true, watermarked_url: true }, take: 1 },
        },
      })
    : [];

  const customerHasHistory = r.customer_identity_id
    ? (await prisma.lead.count({ where: { customer_identity_id: r.customer_identity_id } })) > 0
    : false;

  return ok({
    id: r.id,
    status: r.status,
    created_at: r.created_at,
    tenant_tag: tenantTag(r.authenticated_prospect_id ?? r.prospect_contact ?? r.device_id),
    prospect_name: r.prospect_name,
    prospect_contact: r.prospect_contact,
    customer_identity_id: r.customer_identity_id,
    customer_has_history: customerHasHistory,
    summary: describeRequirement(requirement, {
      subCityName: r.sub_city?.name ?? null,
      moveInFrom: r.move_in_from,
      moveInTo: r.move_in_to,
      occupantCount: r.occupant_count,
    }),
    requirement,
    sub_city: r.sub_city?.name ?? null,
    city: r.sub_city?.city.name ?? null,
    move_in_from: r.move_in_from,
    move_in_to: r.move_in_to,
    occupant_count: r.occupant_count,
    notes: r.notes,
    saved_search_name: r.saved_search?.name ?? null,
    matched_lead_id: r.matched_lead_id,
    closed_reason: r.closed_reason,
    suggested_listings: suggestions.map((l) => ({
      id: l.id,
      title: l.title,
      price: l.price.toString(),
      property_type: l.property_type,
      purpose: l.purpose,
      bedrooms: l.property_metadata?.bedrooms ?? 0,
      bathrooms: l.property_metadata?.bathrooms ?? 0,
      sub_city: l.sub_city.name,
      city: l.sub_city.city.name,
      is_high_value: l.is_high_value,
      thumbnail: l.media[0] ?? null,
    })),
  });
}

/**
 * Match a brief to a listing (Phase 4's conversion, the analogue of
 * convertContactAttemptToLead).
 *
 * Creates an ordinary listing-scoped Lead with source = find_me and hands the case
 * to the existing pipeline. Atomic with the same status guard that function uses,
 * so a concurrent match loses and its Lead is rolled back.
 */
export async function matchPropertyRequestToLead(
  requestId: string,
  listingId: string,
): Promise<ServerActionResult<{ leadId: string; merged: boolean }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const r = await prisma.propertyRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true, status: true, city_id: true,
      prospect_name: true, prospect_contact: true, authenticated_prospect_id: true,
      customer_identity_id: true,
      purpose: true, property_types: true, sub_city_id: true,
      budget_min: true, budget_max: true, bedrooms_min: true, bathrooms_min: true,
      area_min: true, area_max: true,
      move_in_from: true, move_in_to: true, occupant_count: true, notes: true,
      sub_city: { select: { name: true } },
    },
  });
  if (!r) return err('NOT_FOUND', 'Request not found.');

  const cityIds = await callCenterCityIds(actor);
  if (cityIds !== null && r.city_id !== null && !cityIds.includes(r.city_id)) {
    return err('NOT_FOUND', 'Request not found.');
  }
  if (r.status !== 'pending') {
    return { data: null, error: appError('CONFLICT', 'This request has already been handled.') };
  }

  const listing = await prisma.listing.findFirst({
    where: { id: listingId, status: 'active', is_public: true, deleted_at: null },
    select: { id: true, sub_city: { select: { city_id: true } } },
  });
  if (!listing) return err('NOT_FOUND', 'That listing is not available.');
  // An agent may only put a case into a city they serve, matching every other
  // write in this pipeline.
  if (cityIds !== null && !cityIds.includes(listing.sub_city.city_id)) {
    return err('NOT_FOUND', 'That listing is not available.');
  }

  // Best-effort prospect identity, same shape as convertContactAttemptToLead.
  let prospectName = r.prospect_name || 'Find-me request';
  let prospectContact = r.prospect_contact ?? '';
  if (r.authenticated_prospect_id) {
    const p = await prisma.profile.findUnique({
      where: { id: r.authenticated_prospect_id },
      select: { full_name: true, phone_number: true },
    });
    if (p) { prospectName = r.prospect_name || p.full_name; prospectContact = prospectContact || p.phone_number || ''; }
  }

  // Same-listing dedup, identical to the contact path: if this customer already has
  // a live lead on the listing the agent picked, match ONTO it rather than forking a
  // second case and a second showing schedule.
  const dedupIdentity = [
    ...(r.authenticated_prospect_id ? [{ authenticated_prospect_id: r.authenticated_prospect_id }] : []),
    ...(prospectContact ? [{ prospect_contact: prospectContact }] : []),
  ];

  // Qualification carry-forward (§8), but the REQUEST WINS. The customer stated
  // their move-in window and occupancy in this brief, for this search — that is a
  // fresher fact than anything copied off an older lead, so carry-forward only
  // fills what the brief left blank. qualification_source_lead_id is stamped only
  // when it actually contributed, otherwise the
  // `source != null && qualified_at == null` predicate the call-center UI renders
  // as "carried over, unconfirmed" would be claiming something untrue.
  const carried = await resolveCarriedQualification({
    customerIdentityId: r.customer_identity_id,
    excludeListingId: listing.id,
  });
  const moveIn = r.move_in_from ?? (carried?.desired_move_in_date ?? null);
  const occupants = r.occupant_count ?? (carried?.occupant_count ?? null);
  const carriedContributed =
    !!carried &&
    ((r.move_in_from == null && carried.desired_move_in_date != null) ||
      (r.occupant_count == null && carried.occupant_count != null));

  // Advisor ownership (Phase 3b). A matched brief is already a real case — the
  // customer asked for it by name and an agent worked it — so it gets an owner at
  // creation rather than waiting for qualification the way a cold Path-A lead does.
  const owningAdvisorId = await resolveOwningAdvisorId({
    listingId: listing.id,
    tenantId: r.authenticated_prospect_id,
  });

  const summary = describeRequirement(toRequirement(r), {
    subCityName: r.sub_city?.name ?? null,
    moveInFrom: r.move_in_from,
    moveInTo: r.move_in_to,
    occupantCount: r.occupant_count,
  });

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = dedupIdentity.length
        ? await tx.lead.findFirst({
            where: {
              listing_id: listing.id,
              status: { notIn: ['converted', 'archived'] },
              OR: dedupIdentity,
            },
            orderBy: { created_at: 'desc' },
            select: { id: true },
          })
        : null;

      const lead = existing ?? await tx.lead.create({
        data: {
          listing_id: listing.id,
          prospect_name: prospectName,
          prospect_contact: prospectContact,
          // The brief itself, not a generic "converted from…" string: the agent who
          // opens this lead later needs to see what was actually asked for.
          message: r.notes ? `Find-me request: ${summary}\n\n${r.notes}` : `Find-me request: ${summary}`,
          authenticated_prospect_id: r.authenticated_prospect_id,
          source: 'find_me',
          status: 'new',
          tc_accepted_at: new Date(),
          customer_identity_id: r.customer_identity_id,
          ...(owningAdvisorId ? { owning_advisor_id: owningAdvisorId } : {}),
          // Seeded, NOT qualified: status stays `new` and qualified_at stays null so
          // the agent confirms rather than re-collects, and funnel reporting is
          // untouched. budget_confirmed is never seeded — the brief carries a budget
          // BAND, not an assertion against this listing's price (same rule
          // resolveCarriedQualification applies, and for the same reason).
          desired_move_in_date: moveIn,
          occupant_count: occupants,
          ...(carriedContributed ? { qualification_source_lead_id: carried!.source_lead_id } : {}),
        },
        select: { id: true },
      });

      // Merge branch: fill the identity only when the existing lead has none.
      // Never displace one — re-pointing would silently move that case's history.
      if (existing && r.customer_identity_id) {
        await tx.lead.updateMany({
          where: { id: existing.id, customer_identity_id: null },
          data: { customer_identity_id: r.customer_identity_id },
        });
      }

      // Atomic guard: only flip if still pending. Losing (count 0) throws → the
      // Lead created above is rolled back.
      const flipped = await tx.propertyRequest.updateMany({
        where: { id: requestId, status: 'pending' },
        data: { status: 'matched', matched_lead_id: lead.id, matched_at: new Date(), matched_by_id: actor.id },
      });
      if (flipped.count === 0) throw new Error('RACE_LOST');

      await tx.auditLog.create({
        data: {
          action: 'property_request_matched',
          entity_type: 'property_request',
          entity_id: requestId,
          actor_id: actor.id,
          new_value: {
            listing_id: listing.id,
            lead_id: lead.id,
            merged: !!existing,
            customer_identity_id: r.customer_identity_id,
            owning_advisor_id: existing ? null : owningAdvisorId ?? null,
            qualification_source_lead_id: carriedContributed ? carried!.source_lead_id : null,
          },
          note: existing
            ? 'Matched find-me request onto an existing active lead (dedup)'
            : 'Matched find-me request to a listing',
        },
      });

      return { leadId: lead.id, merged: !!existing };
    });

    revalidatePath('/admin/call-center');
    revalidatePath(`/admin/call-center/requests/${requestId}`);
    return ok(result);
  } catch (e) {
    if (e instanceof Error && e.message === 'RACE_LOST') {
      return { data: null, error: appError('CONFLICT', 'This request was just handled by someone else.') };
    }
    console.error('[matchPropertyRequestToLead]', e);
    return err('INTERNAL', 'Failed to match the request.');
  }
}

/**
 * Close a brief without a match. Required because these rows never expire: without
 * an explicit close, a request nobody can fill sits in the queue forever.
 */
export async function closePropertyRequest(
  requestId: string,
  reason: string,
): Promise<ServerActionResult<{ id: string }>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const trimmed = reason?.trim();
  if (!trimmed) return err('VALIDATION_ERROR', 'A reason is required to close a request.');

  const r = await prisma.propertyRequest.findUnique({
    where: { id: requestId },
    select: { id: true, status: true, city_id: true },
  });
  if (!r) return err('NOT_FOUND', 'Request not found.');

  const cityIds = await callCenterCityIds(actor);
  if (cityIds !== null && r.city_id !== null && !cityIds.includes(r.city_id)) {
    return err('NOT_FOUND', 'Request not found.');
  }
  if (r.status !== 'pending') {
    return { data: null, error: appError('CONFLICT', 'This request has already been handled.') };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const flipped = await tx.propertyRequest.updateMany({
        where: { id: requestId, status: 'pending' },
        data: { status: 'closed', closed_reason: trimmed, closed_at: new Date(), closed_by_id: actor.id },
      });
      if (flipped.count === 0) throw new Error('RACE_LOST');

      await tx.auditLog.create({
        data: {
          action: 'property_request_closed',
          entity_type: 'property_request',
          entity_id: requestId,
          actor_id: actor.id,
          new_value: { closed_reason: trimmed },
          note: 'Closed find-me request without a match',
        },
      });
    });

    revalidatePath('/admin/call-center');
    revalidatePath(`/admin/call-center/requests/${requestId}`);
    return ok({ id: requestId });
  } catch (e) {
    if (e instanceof Error && e.message === 'RACE_LOST') {
      return { data: null, error: appError('CONFLICT', 'This request was just handled by someone else.') };
    }
    console.error('[closePropertyRequest]', e);
    return err('INTERNAL', 'Failed to close the request.');
  }
}

// ============================================================================
// AGENT-TAKEN BRIEF (Phase 1 — docs/callcenter/sep_25_implementationplan.md §5,
// Phase 1 scope item 4: "handle the no-match outcome deliberately")
// ============================================================================

/**
 * WHY THIS EXISTS. Customer lookup without this is a dead end: an agent types the
 * number of the person on the line, finds nobody, and the screen has nothing to
 * offer them. The customer ringing in cold who wants something we haven't listed
 * IS a find-me brief — the channel already exists, it simply had no operator-side
 * entry point, only the two customer-side ones (the portal form and the mobile
 * `create_find_me_request` RPC).
 *
 * DISTINCT FROM PHASE 3's "this isn't it, find me something else", which converts
 * an EXISTING interaction (a contact attempt or a lead) into a brief, seeded from
 * the listing they rang about and closing the originating row. This one has no
 * originating row at all — that is exactly what "no match" means — so the two
 * cannot be the same action.
 *
 * WHY NOT REUSE the public find-me action (`public/inquiries.ts#submitFindMe`
 * since Phase 2.3; `public/find-me.ts#submitFindMeRequest` before it). That
 * action is the public write path: it
 * rate-limits by IP, applies a per-device velocity guard, reads the CUSTOMER's
 * session, and silently overwrites an existing open brief. Every one of those is
 * wrong for a staff action taken mid-call, and bolting an `asAgent` flag onto it
 * would give one function two authorization models — the structural hazard the
 * audits call out. What IS shared is everything that could drift: the identity
 * resolver, the contact-key normalizer, and requirementFromSearchFilters, which
 * maps onto the typed columns here exactly as it does there.
 */

export interface CreateFindMeBriefInput {
  name?: string | null;
  /** At least one of phone / whatsapp / telegram is required. */
  phone?: string | null;
  whatsapp?: string | null;
  telegram?: string | null;
  purpose?: string | null;
  propertyTypes?: string[];
  subCityId?: string | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
  bedroomsMin?: number | null;
  /** ISO date strings, as the date inputs produce them. */
  moveInFrom?: string | null;
  moveInTo?: string | null;
  occupantCount?: number | null;
  notes?: string | null;
}

export interface CreateFindMeBriefResult {
  requestId: string;
  identityId: string | null;
  /**
   * True when this customer already had an open brief and we returned THAT one
   * rather than creating a second. The public path silently overwrites in this
   * case; an agent must not, because the row they would flatten is the customer's
   * own submission and the agent is the one person who can reconcile the two by
   * asking.
   */
  existing: boolean;
}

function parseBriefDate(v: string | null | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function positiveInt(v: number | null | undefined, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  return Math.min(Math.floor(v), max);
}

/**
 * Take a find-me brief over the phone, for a customer we have no record of.
 *
 * Call-center roles only. An `advisor` can reach the customer directory (they own
 * the customer relationship) but never this: find-me is intake, and intake is the
 * agent's job — the same split that keeps advisors out of every other queue on
 * this hub.
 */
export async function createFindMeBrief(
  input: CreateFindMeBriefInput,
): Promise<ServerActionResult<CreateFindMeBriefResult>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  // Validated through the SAME key builder the identity resolver writes with, so
  // "accepted here" and "resolvable into an identity" cannot drift apart.
  const contactKeys = buildContactKeys({
    phone: input.phone, whatsapp: input.whatsapp, telegram: input.telegram,
  });
  if (!contactKeys.length) {
    return err('VALIDATION_ERROR', 'Record a phone, WhatsApp or Telegram contact — a brief nobody can be rung back about is unworkable.');
  }

  // One mapper, shared with the public form, so the typed columns are filled the
  // same way from both entry points.
  const requirement = requirementFromSearchFilters({
    purpose: input.purpose ?? undefined,
    property_type: input.propertyTypes,
    sub_city_id: input.subCityId ?? undefined,
    min_price: input.budgetMin ?? undefined,
    max_price: input.budgetMax ?? undefined,
    bedrooms: input.bedroomsMin ?? undefined,
  });

  const notes = input.notes?.trim() || null;
  const moveInFrom = parseBriefDate(input.moveInFrom);
  const moveInTo = parseBriefDate(input.moveInTo);
  const occupantCount = positiveInt(input.occupantCount, 50);

  if (requirementIsEmpty(requirement) && !notes && !moveInFrom && !moveInTo && occupantCount == null) {
    return err('VALIDATION_ERROR', 'Record what they are looking for — a location, a budget, a type, or their own words.');
  }

  const cityIds = await callCenterCityIds(actor);

  // Where. Looked up both to validate the id and to denormalize city_id, which is
  // the ONLY thing the queue can scope agents by — this row has no listing to
  // reach a city through.
  let subCityId: string | null = null;
  let cityId: string | null = null;
  if (requirement.sub_city_id) {
    const sc = await prisma.subCity.findUnique({
      where: { id: requirement.sub_city_id },
      select: { id: true, city_id: true },
    });
    if (!sc) return err('VALIDATION_ERROR', 'That sub-city no longer exists.');
    // An agent may only put work into a city they serve — the same rule
    // matchPropertyRequestToLead applies to the listing it matches onto. Without
    // it an agent could file a brief that vanishes from their own queue the
    // instant it is written.
    if (cityIds !== null && !cityIds.includes(sc.city_id)) {
      return err('VALIDATION_ERROR', 'You do not cover that sub-city.');
    }
    subCityId = sc.id;
    cityId = sc.city_id;
  }

  try {
    // Fails soft to null, like every other caller: a returning-customer nicety
    // must never be what stops an agent recording the brief. `actorId` is the
    // AGENT — it is stamped on the merge-review audit row, never treated as the
    // customer's own profile.
    const identityId = await resolveCustomerIdentity({
      phone: input.phone, whatsapp: input.whatsapp, telegram: input.telegram,
      actorId: actor.id,
    });

    // One customer, one open brief. Unlike the public path this does NOT overwrite
    // it — the agent is handed the existing brief to reconcile on the call.
    if (identityId) {
      const open = await prisma.propertyRequest.findFirst({
        where: { customer_identity_id: identityId, status: 'pending' },
        orderBy: { created_at: 'desc' },
        select: { id: true },
      });
      if (open) return ok({ requestId: open.id, identityId, existing: true });
    }

    // If the resolved identity already belongs to an account, the brief belongs to
    // that account too — the customer has simply rung in rather than filling the
    // form. Read from the identity rather than trusted from the operator: an agent
    // types a phone number, never a profile id.
    const authenticatedProspectId = identityId
      ? (
          await prisma.customerIdentity.findUnique({
            where: { id: identityId },
            select: { profile_id: true },
          })
        )?.profile_id ?? null
      : null;

    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.propertyRequest.create({
        data: {
          prospect_name: input.name?.trim() || null,
          // The normalized phone-shaped key, not the raw typing — so this column
          // matches profiles.phone_number and the identity's contact points byte
          // for byte.
          prospect_contact:
            contactKeys.find((k) => k.channel !== 'telegram')?.value ?? contactKeys[0].value,
          authenticated_prospect_id: authenticatedProspectId,
          customer_identity_id: identityId,
          purpose: requirement.purpose,
          property_types: requirement.property_types as PropertyType[],
          sub_city_id: subCityId,
          city_id: cityId,
          budget_min: requirement.budget_min,
          budget_max: requirement.budget_max,
          bedrooms_min: requirement.bedrooms_min,
          bathrooms_min: requirement.bathrooms_min,
          area_min: requirement.area_min,
          area_max: requirement.area_max,
          move_in_from: moveInFrom,
          move_in_to: moveInTo,
          occupant_count: occupantCount,
          notes,
        },
        select: { id: true },
      });

      // PropertyRequest has no created_by column — briefs are overwhelmingly
      // customer-submitted, and adding one for the operator-taken minority would
      // sit NULL on every other row. The audit log already answers "who filed
      // this", is append-only, and is where the other two ways a brief changes
      // hands (matched / closed) are recorded, so attribution stays in one place.
      await tx.auditLog.create({
        data: {
          action: 'property_request_created',
          entity_type: 'property_request',
          entity_id: row.id,
          actor_id: actor.id,
          new_value: { customer_identity_id: identityId, city_id: cityId, sub_city_id: subCityId },
          note: 'Find-me brief taken by a call-center agent from a customer lookup',
        },
      });

      return row;
    });

    revalidatePath('/admin/call-center');
    revalidatePath('/admin/call-center/requests');
    return ok({ requestId: created.id, identityId, existing: false });
  } catch (e) {
    console.error('[createFindMeBrief]', e);
    return err('INTERNAL', 'Failed to record the brief.');
  }
}

// ============================================================================
// LEAD ⇄ FIND-ME BRIDGE (Phase 3 — docs/callcenter/sep_25_implementationplan.md
// §2.4, §5 Phase 3 scope item 1: "This isn't it — find me something else.")
// ============================================================================

export interface ConvertInteractionToFindMeInput {
  /** Exactly one of these — the interaction being converted. */
  attemptId?: string;
  leadId?: string;
  /**
   * Requirement fields as the agent edited them from the seeded starting point
   * (type/sub-city/price band derived from the listing). An omitted field falls
   * back to that seed, never to empty — a cleared sub-city sends `null`
   * explicitly ("no preference"), which is different from not sending the key.
   */
  purpose?: string | null;
  propertyTypes?: string[];
  subCityId?: string | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
  bedroomsMin?: number | null;
  notes?: string | null;
}

export interface ConvertInteractionToFindMeResult {
  requestId: string;
}

/**
 * §2.4's correction, made into a feature. A contact-attempt/lead's requirement
 * fields belong to the LISTING the customer rang about — writing intent/type/
 * location/budget onto the Lead a second time creates a copy of facts the
 * Listing row already owns, and drifts. When what the customer wants diverges
 * from that listing, the right move is not to overwrite the Lead's fields —
 * it is "this isn't it, find me something else", which is exactly a
 * PropertyRequest: the third intake channel, seeded from this interaction
 * instead of typed from scratch.
 *
 * ONE interaction becomes ONE brief, but the two source kinds are handled
 * differently because their state machines differ:
 *   - A LEAD is CLOSED (closure_reason = requirements_changed) by reusing
 *     closeLead() verbatim — including its live-showing guard — rather than
 *     re-implementing it. Closing happens FIRST, before the brief is created,
 *     so a closeLead() failure (a verified showing already in progress) never
 *     leaves an orphan brief behind.
 *   - A CONTACT ATTEMPT has no closure state to move to: ContactAttemptStatus
 *     is a closed vocabulary by design (§2.6) and this phase's schema budget
 *     has no room for a fourth value. It is LINKED instead — left exactly as
 *     it was (pending, still workable, still due to expire on its own clock)
 *     with an audit row correlating it to the new brief.
 */
export async function convertInteractionToFindMeBrief(
  input: ConvertInteractionToFindMeInput,
): Promise<ServerActionResult<ConvertInteractionToFindMeResult>> {
  const actor = await ensureCallCenter();
  if (!actor) return err('UNAUTHORIZED', 'Call Center only.');
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };

  const sourceCount = Number(!!input.attemptId) + Number(!!input.leadId);
  if (sourceCount !== 1) {
    return err('VALIDATION_ERROR', 'Exactly one source interaction is required.');
  }

  const cityIds = await callCenterCityIds(actor);

  interface Source {
    prospectName: string | null;
    prospectContact: string;
    authenticatedProspectId: string | null;
    customerIdentityId: string | null;
    moveInFrom: Date | null;
    occupantCount: number | null;
    listing: {
      title: string; price: Prisma.Decimal; property_type: PropertyType; purpose: string;
      sub_city_id: string; sub_city_name: string;
    };
  }

  let source: Source;

  if (input.attemptId) {
    const a = await prisma.contactAttempt.findFirst({
      where: {
        id: input.attemptId,
        ...(cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {}),
      },
      select: {
        id: true, status: true, prospect_contact: true, authenticated_prospect_id: true, customer_identity_id: true,
        listing: {
          select: {
            title: true, price: true, property_type: true, purpose: true, sub_city_id: true,
            sub_city: { select: { name: true } },
          },
        },
      },
    });
    if (!a) return err('NOT_FOUND', 'Contact attempt not found.');
    if (a.status !== 'pending') {
      return { data: null, error: appError('CONFLICT', 'This request is no longer pending.') };
    }
    source = {
      prospectName: null,
      prospectContact: a.prospect_contact ?? '',
      authenticatedProspectId: a.authenticated_prospect_id,
      customerIdentityId: a.customer_identity_id,
      moveInFrom: null,
      occupantCount: null,
      listing: {
        title: a.listing.title, price: a.listing.price, property_type: a.listing.property_type,
        purpose: a.listing.purpose, sub_city_id: a.listing.sub_city_id, sub_city_name: a.listing.sub_city.name,
      },
    };
  } else {
    const l = await prisma.lead.findFirst({
      where: {
        id: input.leadId!,
        ...(cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {}),
      },
      select: {
        id: true, status: true, prospect_name: true, prospect_contact: true,
        authenticated_prospect_id: true, customer_identity_id: true,
        desired_move_in_date: true, occupant_count: true,
        listing: {
          select: {
            title: true, price: true, property_type: true, purpose: true, sub_city_id: true,
            sub_city: { select: { name: true } },
          },
        },
      },
    });
    if (!l) return err('NOT_FOUND', 'Lead not found.');
    if (l.status === 'converted' || l.status === 'archived') {
      return { data: null, error: appError('CONFLICT', 'This case is already closed.') };
    }
    source = {
      prospectName: l.prospect_name,
      prospectContact: l.prospect_contact,
      authenticatedProspectId: l.authenticated_prospect_id,
      customerIdentityId: l.customer_identity_id,
      moveInFrom: l.desired_move_in_date,
      occupantCount: l.occupant_count,
      listing: {
        title: l.listing.title, price: l.listing.price, property_type: l.listing.property_type,
        purpose: l.listing.purpose, sub_city_id: l.listing.sub_city_id, sub_city_name: l.listing.sub_city.name,
      },
    };
  }

  // Same rule createFindMeBrief enforces — a brief nobody can be rung back
  // about is unworkable — just backed by contact already captured on this
  // interaction rather than freshly typed.
  if (!source.prospectContact.trim() && !source.authenticatedProspectId) {
    return err(
      'VALIDATION_ERROR',
      'Record how to reach this customer before converting — a brief nobody can be rung back about is unworkable.',
    );
  }

  // Fallback identity resolution, same backstop qualifyLead/convertContactAttemptToLead
  // use: a returning-customer nicety, never a gate.
  const customerIdentityId =
    source.customerIdentityId ??
    (await resolveCustomerIdentity({
      profileId: source.authenticatedProspectId,
      phone: source.prospectContact || null,
      actorId: actor.id,
    }));

  const requirement = requirementFromSearchFilters({
    purpose: (input.purpose ?? source.listing.purpose) as 'sale' | 'rent',
    property_type: input.propertyTypes?.length ? input.propertyTypes : [source.listing.property_type],
    sub_city_id: input.subCityId === undefined ? source.listing.sub_city_id : (input.subCityId ?? undefined),
    min_price: input.budgetMin ?? undefined,
    max_price: input.budgetMax ?? undefined,
    bedrooms: input.bedroomsMin ?? undefined,
  });

  const subCityId: string | null = requirement.sub_city_id;
  let cityId: string | null = null;
  if (subCityId) {
    const sc = await prisma.subCity.findUnique({ where: { id: subCityId }, select: { id: true, city_id: true } });
    if (!sc) return err('VALIDATION_ERROR', 'That sub-city no longer exists.');
    if (cityIds !== null && !cityIds.includes(sc.city_id)) {
      return err('VALIDATION_ERROR', 'You do not cover that sub-city.');
    }
    cityId = sc.city_id;
  }

  const notes = input.notes?.trim() || null;

  // Close the ORIGINATING LEAD FIRST — before anything is created — so a
  // closeLead() failure (a verified showing already in progress) never leaves
  // an orphan brief behind.
  if (input.leadId) {
    const closeResult = await closeLead(input.leadId, {
      reason: 'requirements_changed',
      note: `Wanted something different from "${source.listing.title}" — a new find-me brief was filed.`,
    });
    if (closeResult.error) return { data: null, error: closeResult.error };
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.propertyRequest.create({
        data: {
          prospect_name: source.prospectName,
          prospect_contact: source.prospectContact || null,
          authenticated_prospect_id: source.authenticatedProspectId,
          customer_identity_id: customerIdentityId,
          purpose: requirement.purpose,
          property_types: requirement.property_types as PropertyType[],
          sub_city_id: subCityId,
          city_id: cityId,
          budget_min: requirement.budget_min,
          budget_max: requirement.budget_max,
          bedrooms_min: requirement.bedrooms_min,
          bathrooms_min: requirement.bathrooms_min,
          area_min: requirement.area_min,
          area_max: requirement.area_max,
          move_in_from: source.moveInFrom,
          occupant_count: source.occupantCount,
          notes,
        },
        select: { id: true },
      });

      await tx.auditLog.create({
        data: {
          action: 'property_request_created_from_interaction',
          entity_type: 'property_request',
          entity_id: row.id,
          actor_id: actor.id,
          new_value: {
            customer_identity_id: customerIdentityId,
            city_id: cityId,
            sub_city_id: subCityId,
            source: input.attemptId ? { contact_attempt_id: input.attemptId } : { lead_id: input.leadId },
          },
          note: input.attemptId
            ? 'Requirements changed — brief filed from an open contact attempt'
            : 'Requirements changed — case closed and a new find-me brief filed',
        },
      });

      return row;
    });

    // The attempt has no closure state of its own (see the function header) —
    // link it to the brief via the audit trail instead, best-effort so a
    // failure here never loses the brief just created.
    if (input.attemptId) {
      try {
        await prisma.auditLog.create({
          data: {
            action: 'property_request_created_from_interaction',
            entity_type: 'contact_attempt',
            entity_id: input.attemptId,
            actor_id: actor.id,
            new_value: { property_request_id: created.id },
            note: 'Requirements changed — linked to a new find-me brief; this attempt was left as-is',
          },
        });
      } catch (e) {
        console.error('[convertInteractionToFindMeBrief] attempt link audit failed', e);
      }
    }

    revalidatePath('/admin/call-center');
    revalidatePath('/admin/call-center/requests');
    if (input.attemptId) revalidatePath(`/admin/call-center/${input.attemptId}`);
    if (input.leadId) revalidatePath(`/admin/call-center/lead/${input.leadId}`);
    return ok({ requestId: created.id });
  } catch (e) {
    console.error('[convertInteractionToFindMeBrief]', e);
    return err('INTERNAL', 'Failed to convert to a find-me brief.');
  }
}
