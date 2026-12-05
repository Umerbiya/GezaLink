/**
 * SEO rules shared by the portal pages, the sitemap, the proxy and `packages/api` (S6.6, plan stage 6 §S6.6).
 *
 * Pure and dependency free, so the proxy (which must stay light) can import it. Two things live here:
 *
 *  1. **What a listing's address answers.** A live listing is a 200. A rented, sold or expired one stays up for
 *     {@link CLOSED_LISTING_WINDOW_DAYS} days with a "No longer available" note and similar listings (people arrive from a saved link or a
 *     search result and need somewhere to go), then it is **410 Gone**: the page was here and will not come back, which tells a crawler to
 *     drop it sooner than a 404 does. A taken-down or deleted listing is 410 at once and shows nothing. A listing that is not public yet
 *     or is only paused is a plain 404 (it may well come back, and nothing about it should be visible).
 *  2. **The landing-page address.** `/{city}/{type}-for-{purpose}`, for example `/addis-ababa/apartments-for-rent`, built from the location
 *     data. {@link parseLandingSegment} is strict: a segment is accepted only if {@link landingSegment} would have produced it, so there is
 *     exactly one URL per page and no near-duplicates for a crawler to index.
 *
 * The status and the close time are read from the row (`closed_at` is stamped by the trigger of S6.6's migration).
 */

/** How long a rented, sold or expired listing's page stays up before it answers 410. */
export const CLOSED_LISTING_WINDOW_DAYS = 30;

const DAY_MS = 86_400_000;

export type ListingPageState =
  | { kind: 'live' }
  | { kind: 'closed'; closedAt: Date | null; daysLeft: number }
  | { kind: 'gone' }
  | { kind: 'hidden' };

export interface ListingPageFacts {
  status: string;
  deleted_at: Date | null;
  closed_at: Date | null;
}

const LIVE = ['active', 'under_offer'];
const CLOSED_WITH_PAGE = ['rented', 'sold', 'expired'];
const GONE = ['removed', 'archived'];

/**
 * What the address of a listing answers. `closed_at` of `null` on a closed status cannot happen after the migration's backfill and the
 * trigger; if it ever did, the safe answer is "closed, full window", never 410 (a wrongly gone page is much harder to undo than a page
 * that stays up a little long).
 */
export function listingPageState(facts: ListingPageFacts, now: Date = new Date()): ListingPageState {
  if (facts.deleted_at !== null) return { kind: 'gone' };
  if (LIVE.includes(facts.status)) return { kind: 'live' };
  if (GONE.includes(facts.status)) return { kind: 'gone' };
  if (CLOSED_WITH_PAGE.includes(facts.status)) {
    if (!facts.closed_at) return { kind: 'closed', closedAt: null, daysLeft: CLOSED_LISTING_WINDOW_DAYS };
    const elapsed = now.getTime() - facts.closed_at.getTime();
    const left = CLOSED_LISTING_WINDOW_DAYS * DAY_MS - elapsed;
    if (left <= 0) return { kind: 'gone' };
    return { kind: 'closed', closedAt: facts.closed_at, daysLeft: Math.ceil(left / DAY_MS) };
  }
  return { kind: 'hidden' };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Landing pages
// ---------------------------------------------------------------------------------------------------------------------------------

export const LANDING_PURPOSES = ['rent', 'sale'] as const;
export type LandingPurpose = (typeof LANDING_PURPOSES)[number];

export const LANDING_PROPERTY_TYPES = ['apartment', 'house', 'condo', 'commercial', 'land'] as const;
export type LandingPropertyType = (typeof LANDING_PROPERTY_TYPES)[number];

/** The plural that starts a landing segment. `null` (every type) is `properties`. */
const TYPE_SLUG: Record<LandingPropertyType, string> = {
  apartment: 'apartments',
  house: 'houses',
  condo: 'condos',
  commercial: 'commercial',
  land: 'land',
};
const ALL_TYPES_SLUG = 'properties';

export interface LandingKey {
  /** `null` is every type. */
  type: LandingPropertyType | null;
  purpose: LandingPurpose;
}

/** `apartments-for-rent`, `properties-for-sale`. */
export function landingSegment(key: LandingKey): string {
  return `${key.type ? TYPE_SLUG[key.type] : ALL_TYPES_SLUG}-for-${key.purpose}`;
}

/** The inverse of {@link landingSegment}, or `null` for anything that function would not have written (case, extra dashes, unknown type). */
export function parseLandingSegment(segment: string): LandingKey | null {
  const m = /^([a-z]+)-for-(rent|sale)$/.exec(segment);
  if (!m) return null;
  const purpose = m[2] as LandingPurpose;
  if (m[1] === ALL_TYPES_SLUG) return { type: null, purpose };
  const type = LANDING_PROPERTY_TYPES.find((t) => TYPE_SLUG[t] === m[1]);
  return type ? { type, purpose } : null;
}

/** Every landing key, the all-types page first within a purpose. */
export function allLandingKeys(): LandingKey[] {
  return LANDING_PURPOSES.flatMap((purpose) => [
    { type: null, purpose } as LandingKey,
    ...LANDING_PROPERTY_TYPES.map((type) => ({ type, purpose }) as LandingKey),
  ]);
}

/** First path segments that belong to a static page, so a city can never shadow one even by a slug that happens to match. */
export const RESERVED_FIRST_SEGMENTS: readonly string[] = [
  'admin', 'account', 'agencies', 'api', 'auth', 'become-agency', 'company', 'dashboard', 'favorites', 'gone', 'help', 'inbox', 'listings',
  'map', 'notifications', 'offers', 'owner', 'pricing', 'saved-searches', 'users', 'viewings', 'appointments',
];

/**
 * The URL form of a city's name: `Addis Ababa` becomes `addis-ababa`. Accents are folded, anything that is not a letter or digit becomes a
 * dash. `null` when nothing is left (a name written only in Ge'ez script has no ASCII slug) or the slug belongs to a static page; such a
 * city simply has no landing pages.
 */
export function citySlug(name: string): string | null {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug || RESERVED_FIRST_SEGMENTS.includes(slug)) return null;
  return slug;
}

/** `/addis-ababa/apartments-for-rent` (no locale prefix). */
export function landingPath(citySlugValue: string, key: LandingKey): string {
  return `/${citySlugValue}/${landingSegment(key)}`;
}
