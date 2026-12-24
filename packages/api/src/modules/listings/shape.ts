/**
 * `listings` — the shapes the service returns (what the contracts in `packages/core-sdk/src/contracts/listings.ts` describe).
 * Money is a string and times are ISO strings, because that is what crosses the wire.
 */

import type { ConstructionStatus, ListingPurpose, PropertyType } from '@Gezalink/database';

import type { ListingRecord, MyListingRow, RevisionRecord } from './queries';
import type { ListingStatus } from './rules';

export interface ListingMetadata {
  bedrooms: number;
  bathrooms: number;
  kitchens: number | null;
  area_sqm: string | null;
  floor_count: number;
  is_furnished: boolean;
  woreda: string | null;
  has_parking: boolean;
  has_generator: boolean;
  has_water_tank: boolean;
  has_elevator: boolean;
  has_security_guard: boolean;
  has_balcony_terrace: boolean;
  nearby_schools: string[];
  nearby_hospitals: string[];
  nearby_markets: string[];
}

export interface PendingRevision {
  id: string;
  reasons: string[];
  changes: { listing?: Record<string, string | number | boolean | null> };
  created_at: string;
}

export interface ListingDetail {
  id: string;
  /** `GZ-YYYY-NNNNNN`, what a customer quotes. */
  reference_number: string;
  owner_id: string;
  status: ListingStatus;
  title: string;
  description: string | null;
  price: string;
  property_type: PropertyType;
  purpose: ListingPurpose;
  sub_city_id: string;
  neighborhood: string | null;
  lat: string | null;
  lng: string | null;
  is_negotiable: boolean;
  construction_status: ConstructionStatus;
  agent_display_name: string | null;
  /** `YYYY-MM-DD`. Not in the REST contract yet (S3.6 adds it with the mobile wizard). */
  available_from: string | null;
  rejection_reason: string | null;
  published_at: string | null;
  ranked_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  metadata: ListingMetadata | null;
  pending_revision: PendingRevision | null;
}

export interface MyListing {
  id: string;
  reference_number: string;
  title: string;
  price: string;
  purpose: ListingPurpose;
  property_type: PropertyType;
  status: ListingStatus;
  sub_city_id: string;
  subcity_name: string | null;
  city_name: string | null;
  rejection_reason: string | null;
  published_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  cover_url: string | null;
  photo_count: number;
  pending_revision_id: string | null;
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export function toMetadata(m: ListingRecord['property_metadata']): ListingMetadata | null {
  if (!m) return null;
  return {
    bedrooms: m.bedrooms,
    bathrooms: m.bathrooms,
    kitchens: m.kitchens,
    area_sqm: m.area_sqm === null ? null : m.area_sqm.toFixed(2),
    floor_count: m.floor_count,
    is_furnished: m.is_furnished,
    woreda: m.woreda,
    has_parking: m.has_parking,
    has_generator: m.has_generator,
    has_water_tank: m.has_water_tank,
    has_elevator: m.has_elevator,
    has_security_guard: m.has_security_guard,
    has_balcony_terrace: m.has_balcony_terrace,
    nearby_schools: m.nearby_schools ?? [],
    nearby_hospitals: m.nearby_hospitals ?? [],
    nearby_markets: m.nearby_markets ?? [],
  };
}

export function toRevision(r: RevisionRecord | null): PendingRevision | null {
  if (!r) return null;
  return { id: r.id, reasons: r.reasons, changes: r.changes as PendingRevision['changes'], created_at: r.created_at.toISOString() };
}

export function toDetail(rec: ListingRecord, revision: RevisionRecord | null): ListingDetail {
  return {
    id: rec.id,
    reference_number: rec.reference_number,
    owner_id: rec.owner_id,
    status: rec.status as ListingStatus,
    title: rec.title,
    description: rec.description,
    price: rec.price.toFixed(2),
    property_type: rec.property_type,
    purpose: rec.purpose,
    sub_city_id: rec.sub_city_id,
    neighborhood: rec.neighborhood,
    lat: rec.lat === null ? null : rec.lat.toString(),
    lng: rec.lng === null ? null : rec.lng.toString(),
    is_negotiable: rec.is_negotiable,
    construction_status: rec.construction_status,
    agent_display_name: rec.agent_display_name,
    available_from: rec.available_from ? rec.available_from.toISOString().slice(0, 10) : null,
    rejection_reason: rec.rejection_reason,
    published_at: iso(rec.published_at),
    ranked_at: iso(rec.ranked_at),
    expires_at: iso(rec.expires_at),
    created_at: rec.created_at.toISOString(),
    updated_at: rec.updated_at.toISOString(),
    metadata: toMetadata(rec.property_metadata),
    pending_revision: toRevision(revision),
  };
}

export function toMyListing(r: MyListingRow): MyListing {
  return {
    ...r,
    purpose: r.purpose as ListingPurpose,
    property_type: r.property_type as PropertyType,
    status: r.status as ListingStatus,
    published_at: iso(r.published_at),
    expires_at: iso(r.expires_at),
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
  };
}
