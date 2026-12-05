import 'server-only';
import { prisma } from '@Gezalink/database';
import { unstable_cache } from 'next/cache';
import { citySlug, parseLandingSegment, type LandingKey } from '@Gezalink/core-sdk/seo';

import { LISTING_DISCOVERABLE } from '../listing-visibility';
import { buildWhere, runFeatured, runSearch, type SearchDb, type SearchFilters, type SearchListingResult } from './search';

// Not a 'use server' module: plain reads the landing pages and the sitemap call on the server (S6.6).
//
// A landing page is one city, one purpose and one property type (or all types): `/addis-ababa/apartments-for-rent`. It is built from the
// location data (`cities`) and the same search the listings page runs, so what it shows is what a search for it would show: the Premium
// strip on top, the city's Featured listings that match, then the organic list. The page's address is a pure function of the data
// (`@Gezalink/core-sdk/seo`), so there is no table of pages to keep in step with the listings.

export type LandingDb = Pick<typeof prisma, 'listing' | '$queryRaw' | 'city' | 'subCity'>;

export interface LandingCity {
  id: string;
  name: string;
  slug: string;
}

/** The cities with a landing address: active, with a name that has a URL form, first come first served on a clash. */
export async function listLandingCities(db: Pick<LandingDb, 'city'> = prisma): Promise<LandingCity[]> {
  const rows = await db.city.findMany({ where: { is_active: true }, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  const seen = new Set<string>();
  const out: LandingCity[] = [];
  for (const r of rows) {
    const slug = citySlug(r.name);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ id: r.id, name: r.name, slug });
  }
  return out;
}

/** One landing page with something on it. */
export interface LandingIndexEntry {
  city_id: string;
  city_name: string;
  city_slug: string;
  type: LandingKey['type'];
  purpose: LandingKey['purpose'];
  count: number;
  /** ISO time of the newest change among its listings: the sitemap's `lastmod`. */
  last_modified: string;
}

/**
 * Every landing page that has at least one listing, with its count: the all-types page of a purpose counts every type, each type its own.
 * The sitemap lists exactly these (an empty page is noindex and left out), and a landing page links to its siblings from them.
 */
export async function computeLandingIndex(db: LandingDb = prisma): Promise<LandingIndexEntry[]> {
  const [cities, groups, subCities] = await Promise.all([
    listLandingCities(db),
    db.listing.groupBy({
      by: ['sub_city_id', 'purpose', 'property_type'],
      where: { ...LISTING_DISCOVERABLE },
      _count: { _all: true },
      _max: { updated_at: true },
    }),
    db.subCity.findMany({ select: { id: true, city_id: true } }),
  ]);
  const cityOfSub = new Map(subCities.map((s) => [s.id, s.city_id]));
  const cityById = new Map(cities.map((c) => [c.id, c]));

  const tally = new Map<string, { city: LandingCity; key: LandingKey; count: number; last: Date }>();
  const add = (city: LandingCity, key: LandingKey, n: number, last: Date | null) => {
    const id = `${city.id}|${key.purpose}|${key.type ?? '*'}`;
    const cur = tally.get(id) ?? { city, key, count: 0, last: new Date(0) };
    cur.count += n;
    if (last && last > cur.last) cur.last = last;
    tally.set(id, cur);
  };
  for (const g of groups) {
    const city = cityById.get(cityOfSub.get(g.sub_city_id) ?? '');
    if (!city) continue;
    const n = g._count._all;
    add(city, { type: g.property_type, purpose: g.purpose }, n, g._max.updated_at);
    add(city, { type: null, purpose: g.purpose }, n, g._max.updated_at);
  }
  return [...tally.values()]
    .sort((a, b) => a.city.name.localeCompare(b.city.name) || b.count - a.count)
    .map((t) => ({
      city_id: t.city.id,
      city_name: t.city.name,
      city_slug: t.city.slug,
      type: t.key.type,
      purpose: t.key.purpose,
      count: t.count,
      last_modified: t.last.toISOString(),
    }));
}

/** `computeLandingIndex`, kept for ten minutes: the sitemap, the home page's links and every landing page's sibling links read it. */
export const getLandingIndex = unstable_cache(() => computeLandingIndex(prisma), ['landing-index'], { revalidate: 600 });

export interface LandingPageData {
  city: LandingCity;
  key: LandingKey;
  /** Listings that match (the organic total, as a search reports it). */
  total: number;
  /** The city's live Featured listings that match; empty when none is boosted. */
  featured: SearchListingResult[];
  premium: SearchListingResult[];
  items: SearchListingResult[];
  nextCursor: string | null;
  /** The filters the page stands for, for the "load more" continuation. */
  filters: SearchFilters;
  /** Sub-cities of the city with a match, busiest first. */
  areas: { id: string; name: string; count: number }[];
}

/** The search a landing page stands for. */
export function landingFilters(cityId: string, key: LandingKey): SearchFilters {
  return { city_id: cityId, purpose: key.purpose, ...(key.type ? { property_type: [key.type] } : {}) };
}

/**
 * The data of `/{city}/{segment}`, or `null` when the address is not one (an unknown city, or a segment `landingSegment` would not have
 * written). A page with no listing is still returned (a visitor who arrives there gets an honest empty page), with `total` 0: the portal
 * marks it noindex and the sitemap leaves it out.
 */
export async function getLandingPage(
  input: { citySlug: string; segment: string; cursor?: string },
  db: LandingDb = prisma,
  now: Date = new Date(),
): Promise<LandingPageData | null> {
  const key = parseLandingSegment(input.segment);
  if (!key) return null;
  const city = (await listLandingCities(db)).find((c) => c.slug === input.citySlug);
  if (!city) return null;

  const filters = landingFilters(city.id, key);
  const firstPage = !input.cursor;
  const [result, featured, groups] = await Promise.all([
    runSearch(db as SearchDb, filters, input.cursor, now),
    firstPage ? runFeatured(db as SearchDb, 0, { kind: 'city', cityId: city.id }, now, filters) : Promise.resolve([]),
    db.listing.groupBy({ by: ['sub_city_id'], where: buildWhere(filters), _count: { _all: true } }),
  ]);
  const names = groups.length
    ? await db.subCity.findMany({ where: { id: { in: groups.map((g) => g.sub_city_id) } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(names.map((n) => [n.id, n.name]));
  const areas = groups
    .flatMap((g) => {
      const name = nameById.get(g.sub_city_id);
      return name ? [{ id: g.sub_city_id, name, count: g._count._all }] : [];
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    city,
    key,
    total: result.total,
    featured,
    premium: result.premium,
    items: result.items,
    nextCursor: result.nextCursor,
    filters,
    areas,
  };
}
