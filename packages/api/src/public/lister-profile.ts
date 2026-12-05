import 'server-only';
import { prisma } from '@Gezalink/database';

import { LISTING_DISCOVERABLE } from '../listing-visibility';
import { loadCardBadges } from './listing-badges';
import { buildOrderBy, SEARCH_SELECT, serialize, type SearchListingResult } from './search';

// Not a 'use server' module: plain reads the public pages call on the server (S3.5).
//
// The public face of a lister: an agency page (`/agencies/<slug>`) or an individual's page (`/users/<id>`). Everything about the
// lister comes from two SECURITY DEFINER functions (`public_agency_page`, `public_lister_page`) that return only what a page may
// show: no phone number or email of a person, the licence number only while the agency holds Verified Agency, the badges from
// `_profile_trust_badges` (never a stored flag, D17). The listings are the discoverable ones, read the way search reads them.

export const LISTER_PAGE_SIZE = 12;

export interface AgencyPage {
  profile_id: string;
  business_name: string;
  slug: string;
  logo_key: string | null;
  cover_key: string | null;
  about_en: string | null;
  about_am: string | null;
  office_address: string | null;
  sub_city_name: string | null;
  city_name: string | null;
  office_phone: string | null;
  website: string | null;
  languages: string[];
  license_number: string | null;
  member_since: number;
  trust_badges: string[];
  status_badges: string[];
}

export interface ListerPage {
  profile_id: string;
  display_name: string;
  avatar_key: string | null;
  member_since: number;
  trust_badges: string[];
  status_badges: string[];
  /** Set when this profile is an agency: the page lives at `/agencies/<slug>`. */
  agency_slug: string | null;
}

export interface ListerListings {
  items: SearchListingResult[];
  total: number;
  page: number;
  page_count: number;
}

/** The client the reads here take: tests pass a rolled-back transaction, the pages pass nothing and get the service-role singleton. */
export type ListerDb = Pick<typeof prisma, '$queryRaw' | 'listing'>;

export async function getAgencyPage(slug: string, db: ListerDb = prisma): Promise<AgencyPage | null> {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 60) return null;
  const rows = await db.$queryRaw<AgencyPage[]>`SELECT * FROM public.public_agency_page(${slug})`;
  return rows[0] ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getListerPage(id: string, db: ListerDb = prisma): Promise<ListerPage | null> {
  if (!UUID.test(id)) return null;
  const rows = await db.$queryRaw<ListerPage[]>`SELECT * FROM public.public_lister_page(${id}::uuid)`;
  return rows[0] ?? null;
}

/** The lister's discoverable listings, newest ranked first, one page at a time. */
export async function getListerListings(profileId: string, page = 1): Promise<ListerListings> {
  const where = { ...LISTING_DISCOVERABLE, owner_id: profileId };
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const [rows, total] = await Promise.all([
    prisma.listing.findMany({
      where,
      select: SEARCH_SELECT,
      orderBy: buildOrderBy('newest'),
      take: LISTER_PAGE_SIZE,
      skip: (safePage - 1) * LISTER_PAGE_SIZE,
    }),
    prisma.listing.count({ where }),
  ]);
  const badges = await loadCardBadges(rows.map((r) => r.id));
  return {
    items: rows.map((r) => serialize(r, badges.get(r.id))),
    total,
    page: safePage,
    page_count: Math.max(1, Math.ceil(total / LISTER_PAGE_SIZE)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// S6.3: the lister on a listing page, and the agency directory.

/**
 * The card on a listing page ("who am I talking to"): an agency's business name and logo, or an individual's first name and initial,
 * with the badges the database derived (`profile_badges`: trust from approved documents, status from a plan and from replies; never a
 * stored flag, D17). No phone number and no email. `null` when the owner has no public face (not active, or nothing live).
 */
export interface ListingLister {
  kind: 'agency' | 'individual';
  profile_id: string;
  name: string;
  /** An object key (resolve with `resolveMediaUrl`): the agency logo or the person's avatar. */
  image_key: string | null;
  /** `/agencies/<slug>` for an agency; an individual's page is `/users/<profile_id>`. */
  agency_slug: string | null;
  member_since: number;
  trust_badges: string[];
  status_badges: string[];
  /** Listings a visitor can see right now (the lister's other live listings are one click away). */
  listing_count: number;
}

export async function getListingLister(ownerId: string, db: ListerDb = prisma): Promise<ListingLister | null> {
  const person = await getListerPage(ownerId, db);
  if (!person) return null;
  const [agency, badges, listing_count] = await Promise.all([
    person.agency_slug ? getAgencyPage(person.agency_slug, db) : Promise.resolve(null),
    db.$queryRaw<{ trust_badges: string[]; status_badges: string[] }[]>`
      SELECT trust_badges, status_badges FROM public.profile_badges WHERE profile_id = ${ownerId}::uuid`,
    db.listing.count({ where: { ...LISTING_DISCOVERABLE, owner_id: ownerId } }),
  ]);
  const b = badges[0];
  return {
    kind: agency ? 'agency' : 'individual',
    profile_id: person.profile_id,
    name: agency?.business_name ?? person.display_name,
    image_key: agency?.logo_key ?? person.avatar_key,
    agency_slug: agency?.slug ?? null,
    member_since: person.member_since,
    trust_badges: b?.trust_badges ?? person.trust_badges,
    status_badges: b?.status_badges ?? person.status_badges,
    listing_count,
  };
}

export const AGENCY_DIRECTORY_PAGE_SIZE = 12;

export interface AgencyCard {
  profile_id: string;
  business_name: string;
  slug: string;
  logo_key: string | null;
  sub_city_name: string | null;
  city_name: string | null;
  member_since: number;
  trust_badges: string[];
  status_badges: string[];
  listing_count: number;
}

export interface AgencyDirectory {
  items: AgencyCard[];
  total: number;
  page: number;
  page_count: number;
}

/** Escapes `\`, `%` and `_`, so a name typed into the search box is matched as text, never as a pattern. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * The agency directory (`/agencies`): agencies that have at least one listing a visitor can see, Verified Agency first, then the
 * busiest, then by name. An agency with nothing live has a page (`/agencies/<slug>`) but no place in the directory. `q` matches the
 * business name. The badges come from the same derivation as the agency page.
 */
export async function listAgencies(options: { q?: string; page?: number } = {}, db: ListerDb = prisma): Promise<AgencyDirectory> {
  const q = (options.q ?? '').trim().slice(0, 80);
  const page = Number.isInteger(options.page) && (options.page as number) > 0 ? (options.page as number) : 1;
  const pattern = q ? likePattern(q) : null;
  const rows = await db.$queryRaw<(AgencyCard & { total: bigint })[]>`
    WITH a AS (
      SELECT ag.profile_id, ag.business_name, ag.slug, ag.logo_key, sc.name AS sub_city_name, c.name AS city_name,
             (EXTRACT(year FROM p.created_at))::integer AS member_since,
             public._profile_trust_badges(ag.profile_id) AS trust_badges,
             (SELECT count(*) FROM public.listings l
               WHERE l.owner_id = ag.profile_id AND public.listing_is_discoverable(l.status, l.deleted_at))::integer AS listing_count
        FROM public.agency_profiles ag
        JOIN public.profiles p ON p.id = ag.profile_id AND p.status = 'active' AND p.deleted_at IS NULL
        LEFT JOIN public.sub_cities sc ON sc.id = ag.sub_city_id
        LEFT JOIN public.cities c ON c.id = sc.city_id
       WHERE (${pattern}::text IS NULL OR ag.business_name ILIKE ${pattern}::text ESCAPE '\\')
    )
    SELECT a.*, coalesce(b.status_badges, ARRAY['member_since']::text[]) AS status_badges, count(*) OVER () AS total
      FROM a
      LEFT JOIN public.profile_badges b ON b.profile_id = a.profile_id
     WHERE a.listing_count > 0
     ORDER BY ('verified_agency' = ANY (a.trust_badges)) DESC, a.listing_count DESC, lower(a.business_name), a.profile_id
     LIMIT ${AGENCY_DIRECTORY_PAGE_SIZE} OFFSET ${(page - 1) * AGENCY_DIRECTORY_PAGE_SIZE}`;
  const total = Number(rows[0]?.total ?? 0);
  return {
    items: rows.map(({ total: _t, ...card }) => card),
    total,
    page,
    page_count: Math.max(1, Math.ceil(total / AGENCY_DIRECTORY_PAGE_SIZE)),
  };
}

/**
 * The agencies the sitemap lists (S6.6): the same rule as the directory (an active profile with at least one listing a visitor can see),
 * without the paging and the badges. An agency with nothing live keeps its page but is not offered to a crawler.
 */
export async function listAgencySlugsForSitemap(db: Pick<ListerDb, '$queryRaw'> = prisma): Promise<{ slug: string; updated_at: Date }[]> {
  return db.$queryRaw<{ slug: string; updated_at: Date }[]>`
    SELECT ag.slug, greatest(ag.updated_at, max(l.updated_at)) AS updated_at
      FROM public.agency_profiles ag
      JOIN public.profiles p ON p.id = ag.profile_id AND p.status = 'active' AND p.deleted_at IS NULL
      JOIN public.listings l ON l.owner_id = ag.profile_id AND public.listing_is_discoverable(l.status, l.deleted_at)
     WHERE ag.slug IS NOT NULL
     GROUP BY ag.slug, ag.updated_at
     ORDER BY ag.slug`;
}
