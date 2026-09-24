'use server';

import crypto from 'node:crypto';
import { prisma, type Prisma, type PropertyType } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { assertActiveAssignment } from './session-security';
import { resolveOwningAdvisorId } from './advisor-ownership';
import { resolveCarriedQualification } from './customer-identity';
import { describeRequirement, type PropertyRequirement } from './find-me-requirement';
import { buildWhere, type SearchFilters } from './public/search';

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

/** 24h is the aging threshold: with no expiry, "waiting too long" is the only starvation signal. */
const AGING_HOURS = 24;

function viewClause(view: PropertyRequestView): Prisma.PropertyRequestWhereInput {
  const dayAgo = new Date(Date.now() - AGING_HOURS * 60 * 60 * 1000);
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
