import { apiClient } from '@/lib/api';
import { resolveMediaUrl } from '@/lib/media-url';
import type {
  CreateListingInput,
  EditableListing,
  ListingMediaItem,
  ListingStatus,
  MyListing,
} from '@/types/listing-management';

/**
 * Owner self-listing write-path via SECURITY DEFINER RPCs scoped to auth.uid()
 * (see db/2026-07-05-owner-broker-self-listing.sql). Everything the mobile app
 * needs to create and manage its own listings lives here.
 */

/** RPC error message → friendly copy. Unknown messages fall through. */
const ERROR_MESSAGES: Record<string, string> = {
  unauthenticated: 'Please sign in again to continue.',
  profile_not_found: 'We could not find your profile.',
  not_an_owner: 'Switch to an owner account to publish a listing.',
  broker_not_allowed: 'Brokers manage listings in the Gezalink Partner app, not here.',
  invalid_title: 'Give your listing a title of at least 10 characters.',
  invalid_price: 'Enter a valid price.',
  invalid_sub_city: 'Choose a valid location.',
  invalid_coordinates: 'The map location is invalid. Please pick a point on the map.',
  not_found: 'This listing no longer exists.',
  listing_has_live_deal: 'This listing is reserved or has a deal being finalised. You can remove it once that is done.',
  forbidden: "You can only manage listings you've created.",
  invalid_status: 'This listing can no longer be changed.',
  // v2 S3.1 (the lifecycle service, listings contracts)
  account_suspended: 'Your account is suspended, so you cannot change listings. Contact support.',
  phone_not_verified: 'Verify your phone number before you submit a listing.',
  incomplete_listing: 'Complete the required details before you submit: a title, a price, a description of at least 80 characters and 3 photos.',
  invalid_outcome: 'Close a rental as rented and a sale as sold.',
  revision_not_found: 'That change no longer exists.',
  revision_not_pending: 'That change has already been reviewed.',
  media_not_found: 'That photo no longer exists.',
  invalid_media_key: 'That photo could not be attached. Please upload it again.',
  too_many_photos: 'A listing can have up to 20 photos.',
  // v2 S3.4 (verification: an ID for an individual, a business licence for an agency)
  verification_pending: 'Your document is already waiting for review. We will tell you as soon as it is decided.',
  already_verified: 'This document is already verified. You can submit a new one when it is about to end.',
  wrong_account_type: 'An ID check is for an individual account and a business licence is for an agency account.',
  invalid_document_type: 'Choose one of the accepted document types.',
  invalid_document_no: 'Enter the document number as printed on it.',
  invalid_name: 'Enter the name exactly as it is printed on the document.',
  invalid_tin: 'The TIN can contain only letters, numbers and dashes.',
  invalid_expiry: 'Enter a date in the future, as written on the document.',
  expiry_required: 'Enter the renewal date of the licence.',
  invalid_evidence_count: 'Upload one to three photos of the document, each only once.',
  invalid_evidence_key: 'One of the photos could not be attached. Please upload it again.',
  evidence_not_uploaded: 'One of the photos did not finish uploading. Please try again.',
  verification_not_found: 'That verification no longer exists.',
  unsupported_format: 'That file type is not supported. Use a photo (JPG, PNG or WebP), a PDF, or an MP4 or WebM video where a video is asked for.',
  file_too_large: 'That file is too large. Document photos and PDFs can be up to 8 MB and a listing video up to 50 MB.',
  invalid_deal_price: 'The discount price must be lower than the asking price.',
  deal_needs_expiry: 'Choose how long the discount should run.',
  deal_expiry_in_past: 'Pick a discount end time in the future.',
  deal_duration_too_long: 'Discounts can run for up to 30 days.',
};

export function friendlyListingError(err: unknown): string {
  const message =
    err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : '';
  return ERROR_MESSAGES[message] ?? 'Something went wrong. Please try again.';
}

/** Grant the signed-in tenant owner capability (idempotent); returns their role. */
export async function becomeOwner(): Promise<string> {
  const { data, error } = await apiClient.call<string>('become_owner');
  if (error) throw error;
  return data as string;
}

/** Trim + drop blanks from a facility-name array; `null` when nothing remains. */
function cleanNameList(names: string[] | undefined): string[] | null {
  if (!names) return null;
  const cleaned = names.map((s) => s.trim()).filter(Boolean);
  return cleaned.length ? cleaned : null;
}

/** Create a draft listing + its metadata; returns the new listing id. */
export async function createListing(input: CreateListingInput): Promise<string> {
  const { data, error } = await apiClient.call<string>('owner_create_listing', {
    p_title: input.title.trim(),
    p_description: input.description?.trim() || null,
    p_price: input.price,
    p_property_type: input.propertyType,
    p_purpose: input.purpose,
    p_sub_city_id: input.subCityId,
    p_bedrooms: input.bedrooms,
    p_bathrooms: input.bathrooms,
    p_area_sqm: input.areaSqm ?? null,
    p_is_furnished: input.isFurnished,
    p_has_parking: input.hasParking,
    p_has_generator: input.hasGenerator,
    p_has_water_tank: input.hasWaterTank,
    p_has_elevator: input.hasElevator,
    p_has_security_guard: input.hasSecurityGuard,
    p_has_balcony_terrace: input.hasBalconyTerrace,
    p_lat: input.lat ?? null,
    p_lng: input.lng ?? null,
    p_floor_count: input.floorCount,
    p_woreda: input.woreda?.trim() || null,
    p_is_negotiable: input.isNegotiable,
    p_construction_status: input.constructionStatus,
    p_kitchens: input.kitchens ?? null,
    p_nearby_schools: cleanNameList(input.nearbySchools),
    p_nearby_hospitals: cleanNameList(input.nearbyHospitals),
    p_nearby_markets: cleanNameList(input.nearbyMarkets),
    p_deal_price: input.discountPrice ?? null,
    p_deal_expires_at: input.discountExpiresAt ?? null,
  });
  if (error) throw error;
  return data as string;
}

/** Move a draft listing into review. */
export async function submitListingForReview(id: string): Promise<void> {
  const { error } = await apiClient.call('owner_submit_listing', { p_id: id });
  if (error) throw error;
}

/** Reset the 30/60-day renewal clock on an active listing; clears demotion. */
export async function renewListing(id: string): Promise<void> {
  const { error } = await apiClient.call('owner_renew_listing', { p_id: id });
  if (error) throw error;
}

/**
 * Update a listing's fields. Editing a LIVE listing sends it back to review
 * (server-side); returns the resulting status.
 */
export async function updateListing(
  id: string,
  input: CreateListingInput,
): Promise<ListingStatus> {
  const { data, error } = await apiClient.call<ListingStatus>('owner_update_listing', {
    p_id: id,
    p_title: input.title.trim(),
    p_description: input.description?.trim() || null,
    p_price: input.price,
    p_property_type: input.propertyType,
    p_purpose: input.purpose,
    p_sub_city_id: input.subCityId,
    p_bedrooms: input.bedrooms,
    p_bathrooms: input.bathrooms,
    p_area_sqm: input.areaSqm ?? null,
    p_is_furnished: input.isFurnished,
    p_has_parking: input.hasParking,
    p_has_generator: input.hasGenerator,
    p_has_water_tank: input.hasWaterTank,
    p_has_elevator: input.hasElevator,
    p_has_security_guard: input.hasSecurityGuard,
    p_has_balcony_terrace: input.hasBalconyTerrace,
    p_lat: input.lat ?? null,
    p_lng: input.lng ?? null,
    p_floor_count: input.floorCount,
    p_woreda: input.woreda?.trim() || null,
    p_is_negotiable: input.isNegotiable,
    p_construction_status: input.constructionStatus,
    p_kitchens: input.kitchens ?? null,
    p_nearby_schools: cleanNameList(input.nearbySchools),
    p_nearby_hospitals: cleanNameList(input.nearbyHospitals),
    p_nearby_markets: cleanNameList(input.nearbyMarkets),
    p_deal_price: input.discountPrice ?? null,
    p_deal_expires_at: input.discountExpiresAt ?? null,
  });
  if (error) throw error;
  return data as ListingStatus;
}

/** End an active/scheduled discount immediately, without resubmitting the whole form. */
export async function clearDiscount(id: string): Promise<void> {
  const { error } = await apiClient.call('owner_clear_deal', { p_id: id });
  if (error) throw error;
}

interface EditableListingRow {
  id: string;
  title: string;
  description: string | null;
  price: string;
  property_type: string;
  purpose: string;
  sub_city_id: string;
  status: string;
  lat: string | null;
  lng: string | null;
  is_negotiable: boolean | null;
  construction_status: string | null;
  deal_price: string | null;
  deal_expires_at: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  kitchens: number | null;
  area_sqm: string | null;
  floor_count: number | null;
  woreda: string | null;
  nearby_schools: string[] | null;
  nearby_hospitals: string[] | null;
  nearby_markets: string[] | null;
  is_furnished: boolean | null;
  has_parking: boolean | null;
  has_generator: boolean | null;
  has_water_tank: boolean | null;
  has_elevator: boolean | null;
  has_security_guard: boolean | null;
  has_balcony_terrace: boolean | null;
}

/** Fetch one of the caller's listings with all fields, for the edit form. */
export async function fetchListingForEdit(id: string): Promise<EditableListing | null> {
  const { data, error } = await apiClient.call<EditableListingRow | null>('owner_get_listing', { p_id: id });
  if (error) throw error;
  const r = data;
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    description: r.description ?? undefined,
    price: Number(r.price),
    propertyType: r.property_type,
    purpose: r.purpose === 'sale' ? 'sale' : 'rent',
    subCityId: r.sub_city_id,
    status: r.status as ListingStatus,
    isNegotiable: !!r.is_negotiable,
    constructionStatus: (r.construction_status ?? 'ready_to_move') as EditableListing['constructionStatus'],
    discountPrice: r.deal_price != null ? Number(r.deal_price) : undefined,
    discountExpiresAt: r.deal_expires_at ?? undefined,
    bedrooms: r.bedrooms ?? 0,
    bathrooms: r.bathrooms ?? 0,
    kitchens: r.kitchens ?? undefined,
    areaSqm: r.area_sqm != null ? Number(r.area_sqm) : undefined,
    floorCount: r.floor_count ?? 0,
    woreda: r.woreda ?? undefined,
    nearbySchools: cleanNameList(r.nearby_schools ?? undefined) ?? undefined,
    nearbyHospitals: cleanNameList(r.nearby_hospitals ?? undefined) ?? undefined,
    nearbyMarkets: cleanNameList(r.nearby_markets ?? undefined) ?? undefined,
    lat: r.lat != null ? Number(r.lat) : undefined,
    lng: r.lng != null ? Number(r.lng) : undefined,
    isFurnished: !!r.is_furnished,
    hasParking: !!r.has_parking,
    hasGenerator: !!r.has_generator,
    hasWaterTank: !!r.has_water_tank,
    hasElevator: !!r.has_elevator,
    hasSecurityGuard: !!r.has_security_guard,
    hasBalconyTerrace: !!r.has_balcony_terrace,
  };
}

/** Soft-delete one of the caller's listings. */
export async function deleteListing(id: string): Promise<void> {
  const { error } = await apiClient.call('owner_delete_listing', { p_id: id });
  if (error) throw error;
}

interface ListingMediaRow {
  id: string;
  storage_url: string;
  is_primary: boolean;
  sort_order: number | null;
}

/** Fetch the saved photos for one of the caller's listings (cover first). */
export async function listListingMedia(listingId: string): Promise<ListingMediaItem[]> {
  const { data, error } = await apiClient.call<ListingMediaRow[]>('owner_list_listing_media', {
    p_listing_id: listingId,
  });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id,
    url: resolveMediaUrl(r.storage_url) ?? '',
    isPrimary: r.is_primary,
    sortOrder: r.sort_order ?? 0,
  }));
}

/** Delete one saved photo; the server promotes a new cover if needed. */
export async function deleteListingMedia(mediaId: string): Promise<void> {
  const { error } = await apiClient.call('owner_delete_listing_media', { p_media_id: mediaId });
  if (error) throw error;
}

/** Make one saved photo the listing cover. */
export async function setPrimaryListingMedia(mediaId: string): Promise<void> {
  const { error } = await apiClient.call('owner_set_primary_media', { p_media_id: mediaId });
  if (error) throw error;
}

/** Persist a new gallery order from the full ordered list of media ids. */
export async function reorderListingMedia(listingId: string, orderedIds: string[]): Promise<void> {
  const { error } = await apiClient.call('owner_set_media_order', {
    p_listing_id: listingId,
    p_ids: orderedIds,
  });
  if (error) throw error;
}

interface MyListingRow {
  id: string;
  title: string;
  price: string;
  purpose: string;
  property_type: string;
  status: string;
  is_public: boolean;
  is_boosted: boolean;
  is_demoted: boolean;
  created_at: string;
  last_renewed_at: string | null;
  activated_at: string | null;
  deal_price: string | null;
  deal_expires_at: string | null;
  subcity_name: string;
  cover_url: string | null;
}

/** Fetch the caller's own listings, newest first. */
export async function fetchMyListings(): Promise<MyListing[]> {
  const { data, error } = await apiClient.call<MyListingRow[]>('get_my_listings');
  if (error) throw error;
  const rows = data ?? [];
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    price: Number(r.price),
    purpose: r.purpose === 'sale' ? 'sale' : 'rent',
    propertyType: r.property_type,
    status: r.status as MyListing['status'],
    isPublic: r.is_public,
    isBoosted: r.is_boosted,
    isDemoted: r.is_demoted,
    createdAt: r.created_at,
    lastRenewedAt: r.last_renewed_at ?? undefined,
    activatedAt: r.activated_at ?? undefined,
    discountPrice: r.deal_price != null ? Number(r.deal_price) : undefined,
    discountExpiresAt: r.deal_expires_at ?? undefined,
    subcityName: r.subcity_name,
    coverUrl: r.cover_url ? (resolveMediaUrl(r.cover_url) ?? undefined) : undefined,
  }));
}
