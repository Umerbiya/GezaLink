'use server';
/**
 * Customer-360 read model (Phase 2 — third-order review §17 Phase 2; first audit
 * C1.3).
 *
 * A QUERY, never a table. Every field here already lives on Lead / ContactAttempt
 * / Offer, each of which already carries both its listing and its customer
 * linkage, so a stored "customer case" row would be a synchronised mirror that
 * every existing write site would have to keep in step — which is precisely why
 * the audits reject a stored `PropertyInterest` (§4, §12). Assembling it on read
 * costs three indexed queries and cannot go stale.
 *
 * What it answers, which nothing in the system could answer before: "everything
 * this one person has done with us, across listings." Same-listing views already
 * exist (the attempt detail's live_offer check, the lead detail) and are untouched.
 */
import { prisma } from '@Gezalink/database';
import { ok, err, type ServerActionResult } from './errors';
import { describeRequirement } from './find-me-requirement';
import { getMyProfile } from './profile';

export interface CustomerCaseLead {
  id: string;
  status: string;
  source: string;
  created_at: Date;
  qualified_at: Date | null;
  listing: { id: string; title: string; sub_city: string };
  owning_advisor_name: string | null;
  /** True while this lead's qualification is carried-over and unconfirmed. */
  qualification_carried_over: boolean;
  /**
   * Why this case closed (Phase 5). Null on a live lead AND on every lead archived
   * before Phase 5 — the 360 view is exactly where the difference shows, since it
   * is read to answer "what happened with this customer before".
   */
  closure_reason: string | null;
  closure_note: string | null;
}

export interface CustomerCaseOffer {
  id: string;
  status: string;
  current_amount: string;
  created_at: Date;
  listing: { id: string; title: string };
  assigned_advisor_name: string | null;
}

export interface CustomerCaseAttempt {
  id: string;
  status: string;
  created_at: Date;
  listing: { id: string; title: string };
  converted_lead_id: string | null;
}

export interface CustomerCaseRequest {
  id: string;
  status: string;
  created_at: Date;
  /** The requirement, already rendered — these rows have no listing to name. */
  summary: string;
  sub_city: string | null;
  matched_lead_id: string | null;
}

export interface CustomerCaseSummary {
  identity_id: string;
  /** Set once this customer has an authenticated Profile (the guest→auth bridge). */
  profile: { id: string; full_name: string; phone_number: string | null } | null;
  contact_points: Array<{ channel: string; value: string }>;
  leads: CustomerCaseLead[];
  offers: CustomerCaseOffer[];
  contact_attempts: CustomerCaseAttempt[];
  /** Find-me briefs (Phase 4). Listing-less by nature — the whole point is that
   *  the customer had not found one. */
  property_requests: CustomerCaseRequest[];
  /**
   * True when rows outside the actor's own cities were withheld. Surfaced rather
   * than hidden so an agent knows the picture is partial and can escalate, instead
   * of concluding the customer has no other history.
   */
  scope_limited: boolean;
}

/**
 * Roles admitted to the customer-360 view: the people who actually work a
 * customer. `call_center_agent` runs intake, `advisor` owns the case, and
 * `super_admin` oversees everything. City/SubCity admins are deliberately NOT
 * admitted in v1 — they manage staff and geography, and the leads list already
 * serves their oversight need; adding them here would widen a
 * customer-PII-bearing surface for no workflow that needs it yet.
 */
const CASE_VIEW_ROLES = ['super_admin', 'call_center_agent', 'advisor'];

export async function getCustomerCaseSummary(
  identityId: string,
): Promise<ServerActionResult<CustomerCaseSummary>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !CASE_VIEW_ROLES.includes(actor.role)) {
    return err('UNAUTHORIZED', 'Not permitted to view customer cases.');
  }

  const identity = await prisma.customerIdentity.findUnique({
    where: { id: identityId },
    select: {
      id: true,
      profile: { select: { id: true, full_name: true, phone_number: true } },
      contact_points: { select: { channel: true, value: true }, orderBy: { created_at: 'asc' } },
    },
  });
  if (!identity) return err('NOT_FOUND', 'Customer not found.');

  // Row scoping. An intake agent is city-scoped everywhere else in this pipeline
  // (getContactAttemptDetail, the queue, the phone match), so the same limit
  // applies here — a cross-listing view must not become the one screen that leaks
  // another city's customers. Advisors and super_admin see the whole picture: an
  // advisor's remit IS the customer, not a geography (their lead scope is
  // owning_advisor_id, not a city), so clipping it would defeat the feature.
  const cityIds =
    actor.role === 'call_center_agent'
      ? (
          await prisma.callCenterAssignment.findMany({
            where: { profile_id: actor.id },
            select: { city_id: true },
          })
        ).map((r) => r.city_id)
      : null;
  const listingScope = cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {};

  // Find-me briefs are scoped on their OWN city_id, not `listingScope` — they have
  // no listing to reach a city through. A brief with no city named stays visible,
  // matching the queue's own rule that an unlocated brief belongs to everyone.
  const requestScope =
    cityIds !== null ? { OR: [{ city_id: { in: cityIds } }, { city_id: null }] } : {};

  const [leads, attempts, offers, requests] = await Promise.all([
    prisma.lead.findMany({
      where: { customer_identity_id: identityId, ...listingScope },
      orderBy: { created_at: 'desc' },
      select: {
        id: true, status: true, source: true, created_at: true, qualified_at: true,
        qualification_source_lead_id: true, closure_reason: true, closure_note: true,
        listing: { select: { id: true, title: true, sub_city: { select: { name: true } } } },
        owning_advisor: { select: { full_name: true } },
      },
    }),
    prisma.contactAttempt.findMany({
      where: { customer_identity_id: identityId, ...listingScope },
      orderBy: { created_at: 'desc' },
      select: {
        id: true, status: true, created_at: true, converted_lead_id: true,
        listing: { select: { id: true, title: true } },
      },
    }),
    // Offers reach the identity through the Profile, not a column of their own:
    // Offer.tenant_id is a REQUIRED FK to Profile, so the linkage already exists
    // and a parallel offers.customer_identity_id would be a second thing to keep
    // in sync (the audits' own conclusion). Consequence: a guest identity with no
    // Profile yet has no offers, which is correct — submitting one requires an
    // account.
    identity.profile
      ? prisma.offer.findMany({
          where: { tenant_id: identity.profile.id, ...listingScope },
          orderBy: { created_at: 'desc' },
          select: {
            id: true, status: true, current_amount: true, created_at: true,
            listing: { select: { id: true, title: true } },
            assigned_advisor: { select: { full_name: true } },
          },
        })
      : Promise.resolve([]),
    prisma.propertyRequest.findMany({
      where: { customer_identity_id: identityId, ...requestScope },
      orderBy: { created_at: 'desc' },
      select: {
        id: true, status: true, created_at: true, matched_lead_id: true,
        purpose: true, property_types: true, sub_city_id: true,
        budget_min: true, budget_max: true, bedrooms_min: true, bathrooms_min: true,
        area_min: true, area_max: true,
        move_in_from: true, move_in_to: true, occupant_count: true,
        sub_city: { select: { name: true } },
      },
    }),
  ]);

  // Did scoping actually withhold anything? Counted without the scope clause so the
  // banner is truthful rather than merely "you are an agent".
  let scopeLimited = false;
  if (cityIds !== null) {
    const [allLeads, allAttempts, allRequests] = await Promise.all([
      prisma.lead.count({ where: { customer_identity_id: identityId } }),
      prisma.contactAttempt.count({ where: { customer_identity_id: identityId } }),
      prisma.propertyRequest.count({ where: { customer_identity_id: identityId } }),
    ]);
    scopeLimited =
      allLeads > leads.length || allAttempts > attempts.length || allRequests > requests.length;
  }

  return ok({
    identity_id: identity.id,
    profile: identity.profile,
    contact_points: identity.contact_points.map((c) => ({ channel: c.channel, value: c.value })),
    leads: leads.map((l) => ({
      id: l.id,
      status: l.status,
      source: l.source,
      created_at: l.created_at,
      qualified_at: l.qualified_at,
      listing: { id: l.listing.id, title: l.listing.title, sub_city: l.listing.sub_city.name },
      owning_advisor_name: l.owning_advisor?.full_name ?? null,
      qualification_carried_over: l.qualification_source_lead_id != null && l.qualified_at == null,
      closure_reason: l.closure_reason,
      closure_note: l.closure_note,
    })),
    offers: offers.map((o) => ({
      id: o.id,
      status: o.status,
      current_amount: o.current_amount.toString(),
      created_at: o.created_at,
      listing: o.listing,
      assigned_advisor_name: o.assigned_advisor?.full_name ?? null,
    })),
    contact_attempts: attempts.map((a) => ({
      id: a.id,
      status: a.status,
      created_at: a.created_at,
      listing: a.listing,
      converted_lead_id: a.converted_lead_id,
    })),
    property_requests: requests.map((r) => ({
      id: r.id,
      status: r.status,
      created_at: r.created_at,
      summary: describeRequirement(
        {
          purpose: r.purpose as 'sale' | 'rent' | null,
          property_types: r.property_types as never,
          sub_city_id: r.sub_city_id,
          budget_min: r.budget_min ? Number(r.budget_min) : null,
          budget_max: r.budget_max ? Number(r.budget_max) : null,
          bedrooms_min: r.bedrooms_min,
          bathrooms_min: r.bathrooms_min,
          area_min: r.area_min,
          area_max: r.area_max,
        },
        {
          subCityName: r.sub_city?.name ?? null,
          moveInFrom: r.move_in_from,
          moveInTo: r.move_in_to,
          occupantCount: r.occupant_count,
        },
      ),
      sub_city: r.sub_city?.name ?? null,
      matched_lead_id: r.matched_lead_id,
    })),
    scope_limited: scopeLimited,
  });
}
