// ============================================================================
// TIER-BASED DATA MASKING ENGINE
// ============================================================================
//
// Sanitizes raw Prisma listing payloads before they leave the server boundary.
// The masking rules enforce business-level data segmentation:
//
//   Tier 1 (tier_1_free):
//     - Owner profile fields EXPOSED (full name, phone number)
//     - Structural titles and references UNMASKED (karta_id, libre_id)
//     - Exact geolocation EXPOSED (lat/lng)
//
//   Tier 2 (tier_2_premium):
//     - Owner phone indicator FULLY OMITTED
//     - Structural references MASKED (karta_id → "K•••••", libre_id → "L•••••")
//     - Exact geolocation STRIPPED (lat/lng → null)
//     - A generic landmark descriptor replaces map pins
//
// This module is pure — no side effects, no database access.
// It runs inline between the Prisma fetch and the client hydration boundary.
// ============================================================================

import { Prisma } from '@Gezalink/database';
import { resolveMediaUrl } from '@Gezalink/api/media-url';

// ============================================================================
// CANONICAL TYPES — mirror the Prisma select shape exactly
// ============================================================================

type ListingTier = 'tier_1_free' | 'tier_2_premium';

interface RawOwnerProfile {
  full_name: string;
  phone_number: string;
}

interface RawPropertyMetadata {
  karta_id: string | null;
  woreda: string | null;
  floor_count: number;
  is_furnished: boolean;
  utilities_status: unknown;
}



interface RawListingMedia {
  id: string;
  storage_url: string;
  watermarked_url: string | null;
  is_primary: boolean;
}

interface RawListingPayload {
  id: string;
  title: string;
  description: string | null;
  price: Prisma.Decimal;
  sub_city: { id: string; name: string };
  listing_tier: ListingTier;
  status: string;
  lat: Prisma.Decimal | null;
  lng: Prisma.Decimal | null;
  activated_at: Date | null;
  owner: RawOwnerProfile;
  property_metadata: RawPropertyMetadata | null;
  media: RawListingMedia[];
}

// ============================================================================
// SANITIZED OUTPUT SHAPE — what client components actually receive
// ============================================================================

export interface SanitizedOwner {
  fullName: string;
  phoneNumber: string | null; // null when masked
}

export interface SanitizedPropertyMeta {
  kartaId: string | null;
  woreda: string | null;
  floorCount: number;
  isFurnished: boolean;
}



export interface SanitizedListing {
  id: string;
  title: string;
  description: string | null;
  price: string; // Serialized Decimal → string for client hydration
  subCity: string;  // sub_city.name
  subCityId: string;
  tier: ListingTier;
  lat: number | null;
  lng: number | null;
  locationHint: string | null; // Landmark descriptor for premium-masked listings
  activatedAt: string | null;
  status: string;
  owner: SanitizedOwner;
  propertyMeta: SanitizedPropertyMeta | null;
  primaryImageUrl: string | null;
  imageCount: number;
}

// ============================================================================
// SUB-CITY → LANDMARK MAPPING
// ============================================================================

// Keyed by sub_city.name (case-insensitive lookup)
const LANDMARK_MAP: Record<string, string> = {
  Bole: 'Meeting point near Bole Medhanialem',
  Yeka: 'Meeting point near Yeka Abado',
  Kirkos: 'Meeting point near Kirkos Sub-city Office',
  Lideta: 'Meeting point near Lideta Church',
  'Nifas Silk Lafto': 'Meeting point near Nifas Silk Lafto Market',
  'Kolfe Keranio': 'Meeting point near Kolfe Keranio Square',
  Gullele: 'Meeting point near Gullele Botanical Garden',
  Arada: 'Meeting point near Arada Giorgis',
  'Akaki Kality': 'Meeting point near Akaki Kality Industrial Area',
  'Lemi Kura': 'Meeting point near Lemi Kura Condominium Hub',
};

// ============================================================================
// MASKING UTILITIES
// ============================================================================

function maskReference(value: string | null, prefix: string): string | null {
  if (!value) return null;
  return `${prefix}${'•'.repeat(5)}`;
}

// ============================================================================
// PRIMARY SANITIZATION FUNCTION
// ============================================================================

function sanitizeListing(raw: RawListingPayload): SanitizedListing {
  const isFree = raw.listing_tier === 'tier_1_free';
  const subCityName = raw.sub_city.name;

  // ── Owner Masking ───────────────────────────────────────────────────────
  const owner: SanitizedOwner = {
    fullName: raw.owner.full_name,
    phoneNumber: isFree ? raw.owner.phone_number : null,
  };

  // ── Geolocation Masking ────────────────────────────────────────────────
  const lat = isFree && raw.lat ? Number(raw.lat) : null;
  const lng = isFree && raw.lng ? Number(raw.lng) : null;
  const locationHint = isFree
    ? null
    : (LANDMARK_MAP[subCityName] ?? 'Meeting point near city center');

  // ── Property Metadata Masking ──────────────────────────────────────────
  let propertyMeta: SanitizedPropertyMeta | null = null;
  if (raw.property_metadata) {
    propertyMeta = {
      kartaId: isFree
        ? raw.property_metadata.karta_id
        : maskReference(raw.property_metadata.karta_id, 'K'),
      woreda: raw.property_metadata.woreda,
      floorCount: raw.property_metadata.floor_count,
      isFurnished: raw.property_metadata.is_furnished,
    };
  }

  // ── Media ──────────────────────────────────────────────────────────────
  const primaryMedia = raw.media.find((m) => m.is_primary);
  // Always serve watermarked_url first; only fall back to storage_url for Tier 1.
  // Values in the DB may be bare keys (post-normalization) or legacy full URLs;
  // resolveMediaUrl handles both.
  const rawPrimary = primaryMedia?.watermarked_url
    ?? (isFree ? primaryMedia?.storage_url ?? null : null);
  const primaryImageUrl = resolveMediaUrl(rawPrimary);

  return {
    id: raw.id,
    title: raw.title,
    description: raw.description,
    price: raw.price.toString(),
    subCity: subCityName,
    subCityId: raw.sub_city.id,
    tier: raw.listing_tier,
    lat,
    lng,
    locationHint,
    activatedAt: raw.activated_at?.toISOString() ?? null,
    status: raw.status,
    owner,
    propertyMeta,
    primaryImageUrl,
    imageCount: raw.media.length,
  };
}

export function sanitizeListings(raw: RawListingPayload[]): SanitizedListing[] {
  return raw.map(sanitizeListing);
}
