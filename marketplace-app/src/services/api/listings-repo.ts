import { apiClient } from '@/lib/api';
import { resolveMediaUrl } from '@/lib/media-url';
import type { ListingQuery } from '@/services/listings';
import type { ConstructionStatus, Property, PropertyStatus, PropertyType } from '@/types/property';

/**
 * Reads listings via the direct-read routes `GET /v1/listings`,
 * `GET /v1/listings/media?ids=` and `GET /v1/listings/:id`
 * (`apps/api/src/routes/v1/direct-reads.ts`), which query the same public
 * read-only views `mobile_listings` / `mobile_listing_media` the app read
 * directly from Supabase before Phase 8 (postgres-owned, filtered to
 * public+active rows). See db/2026-07-02-listings-*.sql.
 */

interface ListingRow {
  id: string;
  reference_number?: string;
  title: string;
  description: string | null;
  price: string | number;
  property_type: string;
  purpose: string;
  // The feed view dropped is_boosted / is_demoted / listing_tier in v2 (S2.4); they are read as false until the
  // screens that use them are removed in Stage 6.
  is_boosted?: boolean;
  /** v1 compatibility column of `mobile_listings`; the app reads `trust_badges` instead. */
  ownership_verification_status?: string;
  /** `verified_owner`, `verified_agency` (D17, S3.4): derived from the lister's approved, unexpired verifications. */
  trust_badges?: string[] | null;
  /** `featured`, `premium`, `under_offer`, `price_reduced` (S4.5: the boosts running now). */
  listing_badges?: string[] | null;
  subcity_name: string;
  city_name: string;
  bedrooms: number | null;
  bathrooms: number | null;
  area_sqm: string | number | null;
  // Present only once the view exposes them (db/2026-08-01-listing-kitchens-nearby.sql).
  kitchens?: number | null;
  // Facility name lists (db/2026-08-02-nearby-facility-names.sql).
  nearby_schools?: string[] | null;
  nearby_hospitals?: string[] | null;
  nearby_markets?: string[] | null;
  has_parking: boolean | null;
  has_generator: boolean | null;
  has_water_tank: boolean | null;
  has_elevator: boolean | null;
  has_security_guard: boolean | null;
  has_balcony_terrace: boolean | null;
  is_furnished: boolean | null;
  owner_name: string | null;
  owner_phone: string | null;
  is_demoted?: boolean | null;
  property_status: string | null;
  construction_status: string | null;
  is_negotiable: boolean | null;
  // Time-limited price drop (db/2026-08-06-listing-deals.sql). Both null unless an
  // owner has an active/scheduled discount on this listing.
  deal_price: string | number | null;
  deal_expires_at: string | null;
  show_map: boolean | null;
  lat: string | number | null;
  lng: string | number | null;
  // Renewal clock for the tenant-facing "Listed …" label. `created_at` is read
  // only as a fallback inside toProperty() and never assigned onto `Property`
  // — creation date must never reach tenant-facing UI.
  last_renewed_at: string | null;
  created_at: string;
  /** First publish (S4.5); the "Newest" sort. Absent from an older view. */
  published_at?: string | null;
  /** `v=3` feed only: on the LAST row of a page that has a next one, where that next page starts. Never a listing field. */
  next_cursor?: string;
  // From property_metadata — present only once the mobile_listings view exposes them
  // (db/2026-08-01-mobile-listings-floor-woreda-construction.sql). Optional so the
  // client keeps working against an older view: the fields simply stay undefined.
  floor_count?: number | null;
  woreda?: string | null;
}

const PROPERTY_STATUS_VALUES: readonly PropertyStatus[] = [
  'under_construction',
  'complete',
  'fully_furnished',
];

function toPropertyStatus(v: string | null): PropertyStatus | undefined {
  return v != null && (PROPERTY_STATUS_VALUES as readonly string[]).includes(v)
    ? (v as PropertyStatus)
    : undefined;
}

const CONSTRUCTION_STATUS_VALUES: readonly ConstructionStatus[] = [
  'off_plan',
  'under_construction',
  'ready_to_move',
];

function toConstructionStatus(v: string | null | undefined): ConstructionStatus | undefined {
  return v != null && (CONSTRUCTION_STATUS_VALUES as readonly string[]).includes(v)
    ? (v as ConstructionStatus)
    : undefined;
}

/** Trim + drop blanks from a stored facility-name array; `undefined` if empty. */
function toNameList(v: string[] | null | undefined): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const names = v.map((s) => s.trim()).filter(Boolean);
  return names.length ? names : undefined;
}

interface MediaRow {
  listing_id: string;
  storage_url: string;
  is_primary: boolean;
  sort_order: number | null;
  media_type: 'image' | 'video' | null;
}

const FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=70';

const TYPE_MAP: Record<string, PropertyType> = {
  house: 'House',
  apartment: 'Apartment',
  condo: 'Condo',
  commercial: 'Commercial',
  land: 'Land',
};

function amenitiesOf(r: ListingRow): string[] {
  const out: string[] = [];
  if (r.has_parking) out.push('Parking');
  if (r.has_generator) out.push('Generator');
  if (r.has_water_tank) out.push('Water Tank');
  if (r.has_elevator) out.push('Elevator');
  if (r.has_security_guard) out.push('Security');
  if (r.has_balcony_terrace) out.push('Balcony');
  if (r.is_furnished) out.push('Furnished');
  return out;
}

function normalizeWhatsapp(phone: string | null): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/\D/g, '');
  if (!digits) return undefined;
  return digits.startsWith('0') ? `251${digits.slice(1)}` : digits;
}

function toProperty(r: ListingRow, mediaByListing: Map<string, MediaRow[]>): Property {
  const rows = (mediaByListing.get(r.id) ?? []).slice().sort((a, b) => {
    // Cover (is_primary) first, then the owner-defined sort order.
    if (a.is_primary !== b.is_primary) return a.is_primary ? -1 : 1;
    return (a.sort_order ?? 0) - (b.sort_order ?? 0);
  });
  const images = rows
    .filter((m) => m.media_type !== 'video')
    .map((m) => resolveMediaUrl(m.storage_url) ?? FALLBACK_IMAGE);
  const video = rows.find((m) => m.media_type === 'video');
  const cover = images[0] ?? FALLBACK_IMAGE;

  return {
    id: r.id,
    referenceNumber: r.reference_number,
    title: r.title,
    price: Number(r.price),
    priceUnit: r.purpose === 'sale' ? 'sale' : 'month',
    type: TYPE_MAP[r.property_type] ?? 'House',
    beds: r.bedrooms ?? 0,
    baths: r.bathrooms ?? 0,
    kitchens: r.kitchens != null ? Number(r.kitchens) : undefined,
    areaSqm: r.area_sqm != null ? Number(r.area_sqm) : 0,
    subcity: r.subcity_name,
    city: r.city_name,
    coverImage: cover,
    images: images.length ? images : [cover],
    video: video ? (resolveMediaUrl(video.storage_url) ?? undefined) : undefined,
    description: r.description ?? undefined,
    amenities: amenitiesOf(r),
    trustBadges: r.trust_badges ?? [],
    listingBadges: r.listing_badges ?? [],
    // S4.5: "boosted" is a Featured boost running now, read from the badges the view derives (there is no is_boosted column any more).
    boosted: (r.listing_badges ?? []).includes('featured'),
    publishedAt: r.published_at ?? undefined,
    isDemoted: !!r.is_demoted,
    propertyStatus: toPropertyStatus(r.property_status),
    constructionStatus: toConstructionStatus(r.construction_status),
    floor: r.floor_count != null ? Number(r.floor_count) : undefined,
    woreda: r.woreda?.trim() ? r.woreda.trim() : undefined,
    nearbySchools: toNameList(r.nearby_schools),
    nearbyHospitals: toNameList(r.nearby_hospitals),
    nearbyMarkets: toNameList(r.nearby_markets),
    isNegotiable: !!r.is_negotiable,
    discountPrice: r.deal_price != null ? Number(r.deal_price) : undefined,
    discountExpiresAt: r.deal_expires_at ?? undefined,
    lastRenewedAt: r.last_renewed_at ?? r.created_at,
    // Defaults to false so an absent/false value never leaks an exact pin.
    showMap: r.show_map === true,
    lat: r.lat != null ? Number(r.lat) : undefined,
    lng: r.lng != null ? Number(r.lng) : undefined,
    listedBy: r.owner_name
      ? {
          name: r.owner_name,
          role: 'Owner',
          phone: r.owner_phone ?? '',
          whatsapp: normalizeWhatsapp(r.owner_phone),
        }
      : undefined,
  };
}

/**
 * The paged feed. A request marked `v=3` pages by KEYSET cursor (`apps/api/src/routes/v1/feed-keyset.ts`): the page after the last
 * row the app has, in the feed's own order, so a listing published while the visitor
 * scrolls cannot repeat or skip a row (the `v=2` offset did both), and a deep page is far cheaper than the offset's. The first page is 10 listings, a screenful and a bit, so it paints
 * fast; every later page is the same size and is asked for before the list ends.
 */
export const FEED_PAGE_SIZE = 10;

export type FeedSort = 'recommended' | 'newest';

export interface FeedPage {
  items: Property[];
  /** Where the next page starts; `null` is the end of the feed. */
  nextCursor: string | null;
  /** There is another page (`nextCursor` is set). */
  hasMore: boolean;
}

/** The filters the server applies (`GET /v1/listings`), in the query string. Empty filters add nothing. */
export function feedFilterParams(q: ListingQuery = {}, sort: FeedSort = 'recommended'): string {
  const p = new URLSearchParams();
  if (q.text?.trim()) p.set('q', q.text.trim());
  if (q.types?.length) p.set('type', q.types.map((t) => t.toLowerCase()).join(','));
  if (q.purpose) p.set('purpose', q.purpose);
  if (q.priceMin != null) p.set('price_min', String(q.priceMin));
  if (q.priceMax != null) p.set('price_max', String(q.priceMax));
  if (q.areaMin != null) p.set('area_min', String(q.areaMin));
  if (q.areaMax != null) p.set('area_max', String(q.areaMax));
  if (q.minBeds != null) p.set('min_beds', String(q.minBeds));
  if (q.minBaths != null) p.set('min_baths', String(q.minBaths));
  if (q.subcity?.trim()) p.set('subcity', q.subcity.trim());
  if (sort !== 'recommended') p.set('sort', sort);
  return p.toString();
}

/** True when `q` narrows the feed, so a screen needs its own filtered pages instead of the unfiltered ones. */
export function hasFeedFilters(q: ListingQuery = {}, sort: FeedSort = 'recommended'): boolean {
  return feedFilterParams(q, sort).length > 0;
}

/**
 * One page of the feed, filtered and ordered by the server, with the photos of exactly those listings. `cursor` is the previous
 * page's `nextCursor` (`null` for the first page); it is opaque, and bound to the sort and filters it came from.
 */
export async function fetchListingsPage(
  cursor: string | null = null,
  q: ListingQuery = {},
  sort: FeedSort = 'recommended',
  limit = FEED_PAGE_SIZE,
): Promise<FeedPage> {
  const filters = feedFilterParams(q, sort);
  const listingsRes = await apiClient.request<ListingRow[]>(
    'GET',
    `/listings?v=3&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${filters ? `&${filters}` : ''}`,
  );
  if (listingsRes.error) throw listingsRes.error;

  const rows = listingsRes.data ?? [];
  if (rows.length === 0) return { items: [], nextCursor: null, hasMore: false };
  // The server marks the last row of a page that has a next one; a page without the mark is the end, however full it is.
  const nextCursor = rows[rows.length - 1].next_cursor ?? null;
  return { items: await rowsToProperties(rows), nextCursor, hasMore: nextCursor !== null };
}

/**
 * `mobile_listings` rows (the feed's, or the smart search's) as `Property`, with their photos. The media fetch is scoped to exactly
 * these listings, batched by `?ids=`: fetching every media row globally risks hitting a row cap and silently dropping a listing's photos.
 */
export async function rowsToProperties(rows: readonly unknown[]): Promise<Property[]> {
  const list = rows as ListingRow[];
  if (list.length === 0) return [];
  const ids = list.map((r) => r.id);
  const mediaRes = await apiClient.request<MediaRow[]>('GET', `/listings/media?v=2&ids=${ids.join(',')}`);
  const media = mediaRes.data ?? [];

  const mediaByListing = new Map<string, MediaRow[]>();
  for (const m of media) {
    const byListing = mediaByListing.get(m.listing_id) ?? [];
    byListing.push(m);
    mediaByListing.set(m.listing_id, byListing);
  }
  return list.map((r) => toProperty(r, mediaByListing));
}

const MATCH_COUNT_CAP = 100;

/** How many listings match, up to 100 (a saved search's badge): one read of the rows, no photos. */
export async function fetchMatchCount(q: ListingQuery): Promise<{ count: number; capped: boolean }> {
  const filters = feedFilterParams(q);
  const res = await apiClient.request<unknown[]>(
    'GET',
    `/listings?v=2&limit=${MATCH_COUNT_CAP}&offset=0${filters ? `&${filters}` : ''}`,
  );
  if (res.error) throw res.error;
  const count = res.data?.length ?? 0;
  return { count, capped: count >= MATCH_COUNT_CAP };
}

/** The first page of the unfiltered feed. */
export async function fetchSupabaseListings(): Promise<Property[]> {
  return (await fetchListingsPage()).items;
}

/**
 * Fetch a single public listing (active + public) by id, with its media. Returns
 * `null` if it isn't publicly visible. Used by the detail screen as a fallback
 * when the listing isn't in the in-memory feed (e.g. opened straight from
 * "My Listings" after publishing).
 *
 * `GET /v1/listings/:id` returns `{ listing, media }` in one round trip (the
 * route's own comment: "kept as one round trip because the app made two in
 * parallel and this is strictly better") — one call instead of the previous
 * `Promise.all` of two.
 */
export async function fetchSupabaseListingById(id: string): Promise<Property | null> {
  const { data, error } = await apiClient.request<{ listing: ListingRow; media: MediaRow[] }>(
    'GET',
    `/listings/${id}`,
  );
  if (error) {
    if (error.message === 'not_found') return null;
    throw error;
  }
  if (!data) return null;

  return toProperty(data.listing, new Map([[id, data.media ?? []]]));
}
