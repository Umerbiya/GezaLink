/**
 * The shortlist — what the advisor is putting in front of the customer
 * (implementation plan Stage 2, Phase 2.5).
 *
 *
 *
 * ---------------------------------------------------------------------------
 * Rules
 * ---------------------------------------------------------------------------
 * 1. **Never touches requirement status.** §2.5 says so in as many words. A
 *    customer rejecting a property is information about the property; the
 *    requirement is still looking. The Phase 1.6 guards would refuse a status
 *    write from here anyway, but nothing in this file tries.
 * 2. **Authorized as `shortlist.write` against the real requirement row**, so
 *    the status-qualified cells (intake while `new`/`qualifying`, the owning
 *    advisor while `active`/`paused`) are decidable — see `requirementScopeOf`.
 * 3. **A closed requirement is read-only.** `super_admin`'s `✓` does not reopen
 *    it, the same rule `requirements.ts` and `follow-ups.ts` apply.
 * 4. **Matching is a query, not a search.** `public/search.ts#buildWhere` is the
 *    marketplace's own filter and is not reused, for two reasons recorded in
 *    `runbook.md` §Phase 2.5: it takes a *single* sub-city where a brief has a
 *    primary plus a set, and it treats `bedrooms` as an **exact** match below 4
 *    where the criteria column is a **minimum** (`bedrooms_min`) — so a
 *    two-bedroom floor would have hidden every three-bedroom flat. It also
 *    imports `server-only` and `next/cache`, which this layer must not carry.
 *    The one thing worth sharing is the visibility triple, and it is three
 *    literals (`status = active`, `is_public`, `deleted_at IS NULL`) that the
 *    tests pin.
 */

import {
  prisma,
  type Prisma,
  type RequirementListingSource,
  type RequirementListingStatus,
} from '@Gezalink/database';

import { LISTING_DISCOVERABLE, isListingDiscoverable } from '../listing-visibility';
import { DomainError } from './errors';
import { assertCan, type Actor } from './permissions';
import { type Db } from './customers';
import { CLOSED_STATUSES, requirementFacts, requirementScopeOf, type RequirementFacts } from './requirements';

function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx));
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** The statuses a human may set. `suggested` is the entry state, not a verdict. */
export const SETTABLE_SHORTLIST_STATUSES = [
  'interested',
  'rejected',
  'unavailable',
] as const satisfies readonly RequirementListingStatus[];

export type SettableShortlistStatus = (typeof SETTABLE_SHORTLIST_STATUSES)[number];

export function isSettableShortlistStatus(v: unknown): v is SettableShortlistStatus {
  return (SETTABLE_SHORTLIST_STATUSES as readonly string[]).includes(v as string);
}

export const SHORTLIST_STATUS_LABELS: Record<RequirementListingStatus, string> = {
  suggested: 'Suggested',
  interested: 'Interested',
  rejected: 'Rejected',
  unavailable: 'Unavailable',
};

/** How many matches one read returns. The picker is a short list, not a search page. */
export const MATCH_LIMIT = 24;

// ---------------------------------------------------------------------------
// Matching — a pure criteria → where translation
// ---------------------------------------------------------------------------

/** The slice of a requirement that decides what matches. */
export interface MatchCriteria {
  purpose: 'sale' | 'rent' | null;
  propertyTypes: readonly string[];
  /** Primary sub-city plus `requirement_areas`. Empty = anywhere in the city. */
  subCityIds: readonly string[];
  cityId: string;
  budgetMin: number | null;
  budgetMax: number | null;
  bedroomsMin: number | null;
}

/**
 * The criteria → `Prisma.ListingWhereInput` translation, separate from the read
 * so the tests can assert it without a database.
 *
 * Every criterion is **optional and additive**: a brief with only a budget
 * matches on budget alone. An empty area set falls back to the requirement's
 * city, never to "everywhere", because an advisor in one city must not be
 * offered another city's stock.
 */
export function buildMatchWhere(c: MatchCriteria, excludeListingIds: readonly string[]): Prisma.ListingWhereInput {
  const where: Prisma.ListingWhereInput = {
    // The marketplace's visibility triple (listing-visibility.ts).
    ...LISTING_DISCOVERABLE,
    // "Managed" — the only stock an advisor can book a showing on
    // (the old `swapLeadProperty` refused anything else).
    is_high_value: true,
  };

  if (excludeListingIds.length > 0) where.id = { notIn: [...excludeListingIds] };
  if (c.purpose) where.purpose = c.purpose;
  if (c.propertyTypes.length > 0) where.property_type = { in: c.propertyTypes as never };

  if (c.subCityIds.length > 0) where.sub_city_id = { in: [...c.subCityIds] };
  else where.sub_city = { city_id: c.cityId };

  if (c.budgetMin !== null || c.budgetMax !== null) {
    where.price = {
      ...(c.budgetMin !== null && { gte: c.budgetMin }),
      ...(c.budgetMax !== null && { lte: c.budgetMax }),
    };
  }

  // A minimum, not an exact count — see rule 4 in the file header.
  if (c.bedroomsMin !== null && c.bedroomsMin > 0) {
    where.property_metadata = { bedrooms: { gte: c.bedroomsMin } };
  }

  return where;
}

export interface MatchingListing {
  id: string;
  title: string;
  price: string;
  propertyType: string;
  purpose: string;
  subCity: string;
  bedrooms: number | null;
  thumbnail: string | null;
}

/**
 * Active, managed, public listings that fit the brief and are **not already on
 * its shortlist** — in any status. A listing the customer rejected stays off the
 * list (re-offering it is `suggestListing`'s deliberate act), and one marked
 * `unavailable` stays off because it is not.
 *
 * Read-authorized as `requirement.read`, so an advisor sees matches only for the
 * briefs they own and intake only for their city.
 */
export async function getMatchingListings(
  requirementId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<MatchingListing[]> {
  const facts = await requirementFacts(db, requirementId);
  assertCan(actor, 'requirement.read', requirementScopeOf(facts));

  const [req, onList] = await Promise.all([
    db.propertyRequirement.findUniqueOrThrow({
      where: { id: requirementId },
      select: {
        purpose: true,
        property_types: true,
        city_id: true,
        primary_sub_city_id: true,
        budget_min: true,
        budget_max: true,
        bedrooms_min: true,
        areas: { select: { sub_city_id: true } },
      },
    }),
    db.requirementListing.findMany({ where: { requirement_id: requirementId }, select: { listing_id: true } }),
  ]);

  const subCityIds = [
    ...new Set([...(req.primary_sub_city_id ? [req.primary_sub_city_id] : []), ...req.areas.map((a) => a.sub_city_id)]),
  ];

  const where = buildMatchWhere(
    {
      purpose: req.purpose,
      propertyTypes: req.property_types,
      subCityIds,
      cityId: req.city_id,
      budgetMin: req.budget_min === null ? null : Number(req.budget_min),
      budgetMax: req.budget_max === null ? null : Number(req.budget_max),
      bedroomsMin: req.bedrooms_min,
    },
    onList.map((r) => r.listing_id),
  );

  const rows = await db.listing.findMany({
    where,
    orderBy: { created_at: 'desc' },
    take: MATCH_LIMIT,
    select: {
      id: true,
      title: true,
      price: true,
      property_type: true,
      purpose: true,
      sub_city: { select: { name: true } },
      property_metadata: { select: { bedrooms: true } },
      media: { where: { media_type: 'image' }, select: { watermarked_url: true }, orderBy: { created_at: 'asc' }, take: 1 },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    price: r.price.toString(),
    propertyType: r.property_type,
    purpose: r.purpose,
    subCity: r.sub_city.name,
    bedrooms: r.property_metadata?.bedrooms ?? null,
    thumbnail: r.media[0]?.watermarked_url ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

function assertWritable(f: RequirementFacts): void {
  if (CLOSED_STATUSES.includes(f.status)) {
    throw new DomainError('requirement_closed', { detail: `requirement ${f.id} is ${f.status}` });
  }
}

export interface ShortlistRow {
  id: string;
  requirementId: string;
  listingId: string;
  status: RequirementListingStatus;
  source: RequirementListingSource;
  note: string | null;
}

const SHORTLIST_SELECT = {
  id: true,
  requirement_id: true,
  listing_id: true,
  status: true,
  source: true,
  note: true,
} as const;

function toRow(r: {
  id: string;
  requirement_id: string;
  listing_id: string;
  status: RequirementListingStatus;
  source: RequirementListingSource;
  note: string | null;
}): ShortlistRow {
  return {
    id: r.id,
    requirementId: r.requirement_id,
    listingId: r.listing_id,
    status: r.status,
    source: r.source,
    note: r.note,
  };
}

/**
 * Put a listing on the shortlist as the advisor's suggestion.
 *
 * An **upsert** on `(requirement_id, listing_id)`, which is `uq_requirement_listing`:
 *
 * - **absent** → created, source `advisor_match`, status `suggested`;
 * - **`interested`** → left as it is. Suggesting something the customer already
 *   likes must not demote it; only the note is refreshed;
 * - **`suggested`** → only the note is refreshed;
 * - **`rejected` / `unavailable`** → back to `suggested`. This is the *deliberate*
 *   re-offer `getMatchingListings` withholds, and its source is kept: how it first
 *   arrived is still true.
 *
 * The listing must be active, public and managed — the same triple the matcher
 * returns — so a stale picker cannot put a closed listing in front of a customer.
 */
export async function suggestListing(
  requirementId: string,
  listingId: string,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<ShortlistRow> {
  const cleanNote = note?.trim() || null;

  return inTx(db, async (tx) => {
    const facts = await requirementFacts(tx, requirementId);
    assertCan(actor, 'shortlist.write', requirementScopeOf(facts));
    assertWritable(facts);

    const listing = await tx.listing.findUnique({
      where: { id: listingId },
      select: { id: true, status: true, is_public: true, is_high_value: true, deleted_at: true, sub_city: { select: { city_id: true } } },
    });
    if (!listing || listing.deleted_at) throw new DomainError('listing_not_found');
    if (!isListingDiscoverable(listing)) {
      throw new DomainError('listing_not_active', { detail: `listing ${listing.id} is ${listing.status}` });
    }
    if (!listing.is_high_value) {
      throw new DomainError('listing_not_managed', { detail: `listing ${listing.id} is not a managed listing` });
    }

    const existing = await tx.requirementListing.findUnique({
      where: { requirement_id_listing_id: { requirement_id: requirementId, listing_id: listingId } },
      select: { id: true, status: true },
    });

    if (!existing) {
      const created = await tx.requirementListing.create({
        data: {
          requirement_id: requirementId,
          listing_id: listingId,
          status: 'suggested',
          source: 'advisor_match',
          note: cleanNote,
          added_by_id: actor.id,
        },
        select: SHORTLIST_SELECT,
      });
      return toRow(created);
    }

    const revive = existing.status === 'rejected' || existing.status === 'unavailable';
    const updated = await tx.requirementListing.update({
      where: { id: existing.id },
      data: {
        ...(revive ? { status: 'suggested' as const } : {}),
        ...(cleanNote !== null ? { note: cleanNote } : {}),
      },
      select: SHORTLIST_SELECT,
    });
    return toRow(updated);
  });
}

/**
 * Record the verdict on one shortlisted listing: `interested`, `rejected` or
 * `unavailable`.
 *
 * **Never touches the requirement's status** — rule 1. The requirement's
 * `last_activity_at` is bumped by the database from the row write, which is the
 * only thing a shortlist change moves.
 *
 * A `rejected` verdict needs no reason, but when the actor gives one it replaces
 * the note: the note is staff-only (`RequirementListing.note`) and "why" is the
 * only thing worth keeping.
 */
export async function setShortlistStatus(
  requirementListingId: string,
  status: SettableShortlistStatus,
  note: string | null | undefined,
  actor: Actor,
  db?: Db,
): Promise<ShortlistRow> {
  if (!isSettableShortlistStatus(status)) {
    throw new DomainError('invalid_input', { detail: `shortlist status ${String(status)}` });
  }
  const cleanNote = note?.trim() || null;

  return inTx(db, async (tx) => {
    const row = await tx.requirementListing.findUnique({
      where: { id: requirementListingId },
      select: { id: true, requirement_id: true },
    });
    if (!row) throw new DomainError('shortlist_entry_not_found', { detail: requirementListingId });

    const facts = await requirementFacts(tx, row.requirement_id);
    assertCan(actor, 'shortlist.write', requirementScopeOf(facts));
    assertWritable(facts);

    const updated = await tx.requirementListing.update({
      where: { id: row.id },
      data: { status, ...(cleanNote !== null ? { note: cleanNote } : {}) },
      select: SHORTLIST_SELECT,
    });
    return toRow(updated);
  });
}

/** What the shortlist screen shows about a row's listing, including who to ring about it. */
export interface ShortlistListing {
  title: string;
  price: string;
  listingStatus: string;
  subCity: string | null;
  /** The property side: the broker when there is one, else the owner. */
  lister: { name: string | null; phone: string | null };
}

/**
 * The shortlist, newest first. Read-authorized as `requirement.read`.
 *
 * The lister's number is the *property* side's, which every staff reader of a
 * requirement needs to confirm availability — it is not the customer's contact
 * and is not masked by `customer.read`.
 */
export async function getShortlist(
  requirementId: string,
  actor: Actor,
  db: Db = prisma,
): Promise<Array<ShortlistRow & ShortlistListing>> {
  const facts = await requirementFacts(db, requirementId);
  assertCan(actor, 'requirement.read', requirementScopeOf(facts));

  const rows = await db.requirementListing.findMany({
    where: { requirement_id: requirementId },
    orderBy: { created_at: 'desc' },
    select: {
      ...SHORTLIST_SELECT,
      listing: {
        select: {
          title: true,
          price: true,
          status: true,
          sub_city: { select: { name: true } },
          owner: { select: { full_name: true, phone_number: true } },
          local_broker: { select: { profile: { select: { full_name: true, phone_number: true } } } },
        },
      },
    },
  });
  return rows.map((r) => {
    const lister = r.listing.local_broker?.profile ?? r.listing.owner;
    return {
      ...toRow(r),
      title: r.listing.title,
      price: r.listing.price.toString(),
      listingStatus: r.listing.status,
      subCity: r.listing.sub_city?.name ?? null,
      lister: { name: lister?.full_name ?? null, phone: lister?.phone_number ?? null },
    };
  });
}
