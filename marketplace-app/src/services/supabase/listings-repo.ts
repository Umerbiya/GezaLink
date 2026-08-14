import { supabase } from '@/lib/supabase';
import type { ConstructionStatus, Property, PropertyStatus, PropertyType } from '@/types/property';

/**
 * Reads listings from the public read-only views `mobile_listings` /
 * `mobile_listing_media` (postgres-owned, filtered to public+active rows) and
 * maps them to the app's `Property` shape. See db/2026-07-02-listings-*.sql.
 */

interface ListingRow {
  id: string;
  title: string;
  description: string | null;
  price: string | number;
  property_type: string;
  purpose: string;
  is_boosted: boolean;
  ownership_verification_status: string;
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
  is_demoted: boolean | null;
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

// Cloudflare R2 / CDN base (project.md §5.6). Absolute URLs pass through; bare
// object keys are prefixed with the CDN base when configured, else resolved via
// Supabase Storage's public URL (partner-app broker uploads write bare keys —
// owner uploads write full URLs, so both formats coexist in listing_media).
const MEDIA_CDN_BASE = process.env.EXPO_PUBLIC_MEDIA_CDN_BASE;
const MEDIA_BUCKET = 'media';

export function resolveMediaUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const key = url.replace(/^\/+/, '');
  if (MEDIA_CDN_BASE) return `${MEDIA_CDN_BASE.replace(/\/+$/, '')}/${key}`;
  return supabase.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
}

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
  const images = rows.filter((m) => m.media_type !== 'video').map((m) => resolveMediaUrl(m.storage_url));
  const video = rows.find((m) => m.media_type === 'video');
  const cover = images[0] ?? FALLBACK_IMAGE;

  return {
    id: r.id,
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
    video: video ? resolveMediaUrl(video.storage_url) : undefined,
    description: r.description ?? undefined,
    amenities: amenitiesOf(r),
    verified: r.ownership_verification_status === 'verified',
    boosted: !!r.is_boosted,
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

export async function fetchSupabaseListings(): Promise<Property[]> {
  const listingsRes = await supabase
    .from('mobile_listings')
    .select('*')
    .order('is_demoted', { ascending: true }) // demoted listings sorted last (§5.3)
    .order('is_boosted', { ascending: false })
    .order('created_at', { ascending: false });

  if (listingsRes.error) throw listingsRes.error;

  const rows = (listingsRes.data as ListingRow[]) ?? [];
  if (rows.length === 0) return [];

  // Scope the media fetch to exactly the listings we're showing. Fetching every
  // media row globally hits PostgREST's 1000-row cap, which can silently drop a
  // listing's photos and force the fallback image (§5.6).
  const ids = rows.map((r) => r.id);
  const mediaRes = await supabase
    .from('mobile_listing_media')
    .select('listing_id,storage_url,is_primary,sort_order,media_type')
    .in('listing_id', ids);

  const media = (mediaRes.data as MediaRow[]) ?? [];

  const mediaByListing = new Map<string, MediaRow[]>();
  for (const m of media) {
    const list = mediaByListing.get(m.listing_id) ?? [];
    list.push(m);
    mediaByListing.set(m.listing_id, list);
  }

  return rows.map((r) => toProperty(r, mediaByListing));
}

/**
 * Fetch a single public listing (active + public) by id, with its media. Returns
 * `null` if it isn't publicly visible. Used by the detail screen as a fallback
 * when the listing isn't in the in-memory feed (e.g. opened straight from
 * "My Listings" after publishing).
 */
export async function fetchSupabaseListingById(id: string): Promise<Property | null> {
  const [listingRes, mediaRes] = await Promise.all([
    supabase.from('mobile_listings').select('*').eq('id', id).maybeSingle(),
    supabase
      .from('mobile_listing_media')
      .select('listing_id,storage_url,is_primary,sort_order,media_type')
      .eq('listing_id', id),
  ]);

  if (listingRes.error) throw listingRes.error;
  const row = listingRes.data as ListingRow | null;
  if (!row) return null;

  const media = (mediaRes.data as MediaRow[]) ?? [];
  return toProperty(row, new Map([[id, media]]));
}
