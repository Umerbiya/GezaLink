import { supabase } from '@/lib/supabase';
import type { CreateListingInput, MyListing } from '@/types/listing-management';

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
  invalid_title: 'Give your listing a title of at least 10 characters.',
  invalid_price: 'Enter a valid price.',
  invalid_sub_city: 'Choose a valid location.',
  invalid_coordinates: 'The map location is invalid. Please pick a point on the map.',
  not_found: 'This listing no longer exists.',
  forbidden: "You can only manage listings you've created.",
  invalid_status: 'This listing can no longer be changed.',
};

export function friendlyListingError(err: unknown): string {
  const message =
    err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : '';
  return ERROR_MESSAGES[message] ?? 'Something went wrong. Please try again.';
}

/** Promote the signed-in tenant to a direct_owner; returns the resulting role. */
export async function becomeOwner(): Promise<string> {
  const { data, error } = await supabase.rpc('become_owner');
  if (error) throw error;
  return data as string;
}

/** Create a draft listing + its metadata; returns the new listing id. */
export async function createListing(input: CreateListingInput): Promise<string> {
  const { data, error } = await supabase.rpc('owner_create_listing', {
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
    p_karta_id: input.kartaId?.trim() || null,
  });
  if (error) throw error;
  return data as string;
}

/** Move a draft listing into review. */
export async function submitListingForReview(id: string): Promise<void> {
  const { error } = await supabase.rpc('owner_submit_listing', { p_id: id });
  if (error) throw error;
}

/** Soft-delete one of the caller's listings. */
export async function deleteListing(id: string): Promise<void> {
  const { error } = await supabase.rpc('owner_delete_listing', { p_id: id });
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
  subcity_name: string;
  cover_url: string | null;
}

/** Fetch the caller's own listings, newest first. */
export async function fetchMyListings(): Promise<MyListing[]> {
  const { data, error } = await supabase.rpc('get_my_listings');
  if (error) throw error;
  const rows = (data as MyListingRow[]) ?? [];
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
    subcityName: r.subcity_name,
    coverUrl: r.cover_url ?? undefined,
  }));
}
