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

export async function getAgencyPage(slug: string): Promise<AgencyPage | null> {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 60) return null;
  const rows = await prisma.$queryRaw<AgencyPage[]>`SELECT * FROM public.public_agency_page(${slug})`;
  return rows[0] ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getListerPage(id: string): Promise<ListerPage | null> {
  if (!UUID.test(id)) return null;
  const rows = await prisma.$queryRaw<ListerPage[]>`SELECT * FROM public.public_lister_page(${id}::uuid)`;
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
