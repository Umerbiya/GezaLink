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
import { prisma, type Prisma } from '@Gezalink/database';
import { ok, err, type ServerActionResult } from './errors';
import { buildContactKeys, splitKeySpaces } from './customer-identity-keys';
import { describeRequirement } from './domain/requirement-criteria';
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
  /**
   * Stable facts about the person (Phase 3, §2.5) — captured once in the intake
   * workspace via updateCustomerPreferences(), read here alongside how they've
   * actually reached us.
   */
  preferred_channel: string | null;
  preferred_language: string | null;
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
      preferred_channel: true,
      preferred_language: true,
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
    preferred_channel: identity.preferred_channel,
    preferred_language: identity.preferred_language,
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

// ============================================================================
// CUSTOMER LOOKUP (Phase 1 — docs/callcenter/sep_25_implementationplan.md §3.1)
// ============================================================================

/**
 * WHY THIS EXISTS. `/admin/call-center/customers/[identityId]` shipped in Phase 2
 * and has been reachable only by following a link from a lead or an attempt that
 * ALREADY knows the identity id. So step 2 of the call center's own operating
 * model — receive, then IDENTIFY — had no entry point: when a person rings in
 * cold, the agent's first move is to type the number they are calling from, and
 * there was nowhere to type it. Everything downstream (identity resolution,
 * qualification carry-forward, the 360 itself) was built behind a door with no
 * handle. This is the handle.
 *
 * A QUERY, NOT AN INDEX TABLE. Same posture as getCustomerCaseSummary above: no
 * denormalized "customer" row, no search table to keep in step. The one index it
 * leans on — `@@index([value])` on CustomerContactPoint — was already created by
 * Phase 2 for exactly this cross-channel lookup.
 *
 * NORMALIZATION IS SHARED, NEVER RE-IMPLEMENTED. The operator's typing goes
 * through the SAME buildContactKeys/splitKeySpaces that resolveCustomerIdentity
 * writes contact points with. A lookup that normalized differently from the
 * writer would silently miss the customer it was pointed at, which is strictly
 * worse than having no lookup at all — the agent would conclude "new customer"
 * and re-interview someone we already know.
 */

/** A contact detail as the directory shows it — enough to confirm, not to harvest. */
export interface CustomerSearchContact {
  channel: string;
  /**
   * Phone-shaped values are masked to their last three digits. The agent already
   * typed the number they are looking for, so masking costs them nothing on the
   * lookup they meant to do — while a NAME search, which can legitimately return
   * twenty people, stops being a way to export a phone book. The full value is one
   * click away on the 360, where reading it is the point.
   */
  masked: string;
}

export interface CustomerSearchRow {
  identity_id: string;
  /** The Profile name once they have an account; otherwise the 360's own wording. */
  display_name: string;
  has_profile: boolean;
  contacts: CustomerSearchContact[];
  lead_count: number;
  /** Non-terminal leads — the ones that are somebody's open work right now. */
  live_lead_count: number;
  /** Newest of their leads / attempts / briefs, within the actor's scope. */
  last_interaction_at: Date | null;
}

/**
 * How the query was READ. Surfaced rather than swallowed because the commonest
 * failure of a lookup like this is silent: the agent types something that is not a
 * resolvable phone number, gets nothing back, and concludes the customer is new.
 * Showing "we searched for +251911234567" — or "this was not recognised as a phone
 * number" — turns a wrong conclusion into a correctable one.
 */
export interface CustomerSearchInterpretation {
  /** Normalized phone-shaped keys the query yielded (E.164). */
  phone_keys: string[];
  /** Normalized Telegram handles the query yielded. */
  telegram_handles: string[];
  /** Digits used for a partial ("last six digits") match, when nothing normalized. */
  digit_fragment: string | null;
  /** The term matched against Profile.full_name, when the query held letters. */
  name_term: string | null;
}

export interface CustomerSearchResult {
  rows: CustomerSearchRow[];
  /** More customers matched than were returned — narrow the query. */
  truncated: boolean;
  /**
   * True when city scoping actually WITHHELD a match — counted unscoped, exactly
   * as getCustomerCaseSummary counts it, so the banner is a fact rather than a
   * reminder that the reader is an agent. This is what tells an agent "this person
   * exists, but their history is in another city" instead of "no such customer".
   */
  scope_limited: boolean;
  interpreted: CustomerSearchInterpretation;
}

const SEARCH_LIMIT_DEFAULT = 25;
const SEARCH_LIMIT_MAX = 50;
/** Terminal lead states, matching every other reader of this pipeline. */
const TERMINAL_LEAD_STATUSES = ['converted', 'archived'] as const;
/** Latin + Ethiopic — a name search has to work in both scripts the portal serves. */
const HAS_LETTER = /[A-Za-zሀ-፿]/;
/** Short enough to be a typo, long enough to be a number's tail. */
const MIN_FRAGMENT_DIGITS = 5;

function maskContactValue(channel: string, value: string): string {
  // A Telegram handle is a public identifier by construction — masking it would
  // make it unrecognisable while protecting nothing.
  if (channel === 'telegram') return `@${value}`;
  if (value.length <= 7) return value;
  return `${value.slice(0, 4)}${'•'.repeat(value.length - 7)}${value.slice(-3)}`;
}

/**
 * Find customers by phone / WhatsApp / Telegram / name.
 *
 * Scoped for `call_center_agent` the same way getCustomerCaseSummary scopes its
 * rows — an identity is reachable only if it has a lead, attempt or brief in one
 * of the agent's cities. `advisor` and `super_admin` search unscoped: an advisor's
 * remit IS the customer rather than a geography, which is the same reason the 360
 * does not clip their view.
 */
export async function searchCustomers(
  query: string,
  opts?: { limit?: number },
): Promise<ServerActionResult<CustomerSearchResult>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !CASE_VIEW_ROLES.includes(actor.role)) {
    return err('UNAUTHORIZED', 'Not permitted to look customers up.');
  }

  const q = (query ?? '').trim();
  if (q.length < 2) {
    return err('VALIDATION_ERROR', 'Type at least two characters — a phone number, a Telegram handle or a name.');
  }

  const limit = Math.min(Math.max(opts?.limit ?? SEARCH_LIMIT_DEFAULT, 1), SEARCH_LIMIT_MAX);

  // One string, tried as every channel. `whatsapp` is deliberately omitted: it
  // shares the phone key space (splitKeySpaces matches phone-shaped values by
  // value alone, ignoring channel), so adding it would produce a duplicate key
  // and no additional match.
  const keys = buildContactKeys({ phone: q, telegram: q });
  const { phoneShaped, telegramHandles } = splitKeySpaces(keys);

  // Partial-number search, but only as a FALLBACK. When the query normalized to a
  // real phone key an exact match is definitive — stored values are always
  // normalized — so widening it into a substring scan would only add noise.
  const digits = q.replace(/\D/g, '');
  const digitFragment =
    phoneShaped.length === 0 && digits.length >= MIN_FRAGMENT_DIGITS ? digits : null;

  const nameTerm = HAS_LETTER.test(q) ? q.replace(/^@+/, '') : null;

  const matchClauses: Prisma.CustomerIdentityWhereInput[] = [];
  if (phoneShaped.length) {
    matchClauses.push({ contact_points: { some: { value: { in: phoneShaped } } } });
    // An identity resolved from a profile id alone carries no contact_point row,
    // so the Profile's own phone is a second place the same customer can be found.
    matchClauses.push({ profile: { phone_number: { in: phoneShaped } } });
  }
  if (telegramHandles.length) {
    matchClauses.push({
      contact_points: { some: { channel: 'telegram', value: { in: telegramHandles } } },
    });
  }
  if (digitFragment) {
    matchClauses.push({ contact_points: { some: { value: { contains: digitFragment } } } });
    matchClauses.push({ profile: { phone_number: { contains: digitFragment } } });
  }
  if (nameTerm) {
    matchClauses.push({ profile: { full_name: { contains: nameTerm, mode: 'insensitive' } } });
  }

  const interpreted: CustomerSearchInterpretation = {
    phone_keys: phoneShaped,
    telegram_handles: telegramHandles,
    digit_fragment: digitFragment,
    name_term: nameTerm,
  };

  // Nothing in the query was usable as any of the four signals — a dead query, not
  // a customer who doesn't exist. Saying so is the whole point of `interpreted`.
  if (matchClauses.length === 0) {
    return ok({ rows: [], truncated: false, scope_limited: false, interpreted });
  }

  try {
    const cityIds =
      actor.role === 'call_center_agent'
        ? (
            await prisma.callCenterAssignment.findMany({
              where: { profile_id: actor.id },
              select: { city_id: true },
            })
          ).map((r) => r.city_id)
        : null;

    const listingScope =
      cityIds !== null ? { listing: { sub_city: { city_id: { in: cityIds } } } } : {};
    // Same rule the queue and the 360 apply: a brief with no city named belongs to
    // everyone, not to nobody.
    const requestScope =
      cityIds !== null ? { OR: [{ city_id: { in: cityIds } }, { city_id: null }] } : {};

    const reachable: Prisma.CustomerIdentityWhereInput =
      cityIds === null
        ? {}
        : {
            OR: [
              { leads: { some: listingScope } },
              { contact_attempts: { some: listingScope } },
              { property_requests: { some: requestScope } },
            ],
          };

    const matched: Prisma.CustomerIdentityWhereInput = { OR: matchClauses };

    const [identities, scopedCount, unscopedCount] = await Promise.all([
      prisma.customerIdentity.findMany({
        where: { AND: [matched, reachable] },
        // updated_at moves whenever a contact point is added, so it is the closest
        // proxy for recency available before the aggregates below are known. The
        // returned page is then re-ordered by real last-interaction.
        orderBy: { updated_at: 'desc' },
        take: limit + 1,
        select: {
          id: true,
          profile: { select: { id: true, full_name: true } },
          contact_points: { select: { channel: true, value: true }, orderBy: { created_at: 'asc' } },
        },
      }),
      prisma.customerIdentity.count({ where: { AND: [matched, reachable] } }),
      cityIds === null
        ? Promise.resolve(0)
        : prisma.customerIdentity.count({ where: matched }),
    ]);

    const truncated = identities.length > limit;
    const page = truncated ? identities.slice(0, limit) : identities;
    const ids = page.map((i) => i.id);

    // Four grouped queries over the returned page only — never one per row. Each
    // carries the same scope clause as the list itself, so an agent never reads a
    // count that includes work in a city they cannot open.
    const [leadTotals, liveLeads, attemptTotals, requestTotals] = ids.length
      ? await Promise.all([
          prisma.lead.groupBy({
            by: ['customer_identity_id'],
            where: { customer_identity_id: { in: ids }, ...listingScope },
            _count: { _all: true },
            _max: { created_at: true },
          }),
          prisma.lead.groupBy({
            by: ['customer_identity_id'],
            where: {
              customer_identity_id: { in: ids },
              status: { notIn: [...TERMINAL_LEAD_STATUSES] },
              ...listingScope,
            },
            _count: { _all: true },
          }),
          prisma.contactAttempt.groupBy({
            by: ['customer_identity_id'],
            where: { customer_identity_id: { in: ids }, ...listingScope },
            _max: { created_at: true },
          }),
          prisma.propertyRequest.groupBy({
            by: ['customer_identity_id'],
            where: { customer_identity_id: { in: ids }, ...requestScope },
            _max: { created_at: true },
          }),
        ])
      : [[], [], [], []];

    const leadCount = new Map(leadTotals.map((r) => [r.customer_identity_id, r._count._all]));
    const liveLeadCount = new Map(liveLeads.map((r) => [r.customer_identity_id, r._count._all]));
    const lastSeen = new Map<string | null, number>();
    for (const group of [leadTotals, attemptTotals, requestTotals]) {
      for (const r of group) {
        const at = r._max.created_at?.getTime();
        if (at == null) continue;
        const prev = lastSeen.get(r.customer_identity_id);
        if (prev == null || at > prev) lastSeen.set(r.customer_identity_id, at);
      }
    }

    const rows: CustomerSearchRow[] = page.map((i) => {
      const last = lastSeen.get(i.id);
      return {
        identity_id: i.id,
        // Matches CustomerCaseView's own wording rather than inventing a third
        // label for the same state — the contacts below are what distinguish two
        // guests from each other.
        display_name: i.profile?.full_name ?? 'Guest customer',
        has_profile: i.profile != null,
        contacts: i.contact_points.map((c) => ({
          channel: c.channel,
          masked: maskContactValue(c.channel, c.value),
        })),
        lead_count: leadCount.get(i.id) ?? 0,
        live_lead_count: liveLeadCount.get(i.id) ?? 0,
        last_interaction_at: last == null ? null : new Date(last),
      };
    });

    rows.sort((a, b) => {
      const at = a.last_interaction_at?.getTime() ?? 0;
      const bt = b.last_interaction_at?.getTime() ?? 0;
      return bt - at;
    });

    return ok({
      rows,
      truncated,
      scope_limited: cityIds !== null && unscopedCount > scopedCount,
      interpreted,
    });
  } catch (e) {
    console.error('[searchCustomers]', e);
    return err('INTERNAL', 'Customer lookup failed.');
  }
}
