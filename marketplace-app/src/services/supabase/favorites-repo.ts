import { supabase } from '@/lib/supabase';

/**
 * Supabase-backed favorites (table `user_favorites`, RLS scoped to auth.uid()).
 * The server is the single source of truth — the app requires sign-in, so there
 * is no guest/on-device cache. `listing_id` is a UUID FK to `listings`; favoriting
 * a listing that isn't a real DB row (e.g. sample-data fallback) will fail the FK,
 * which the provider swallows and reconciles on the next server fetch.
 */

interface FavoriteRow {
  listing_id: string;
}

export async function fetchServerFavorites(): Promise<string[]> {
  const { data, error } = await supabase.from('user_favorites').select('listing_id');
  if (error) throw error;
  return ((data as FavoriteRow[]) ?? []).map((r) => r.listing_id);
}

export async function addServerFavorite(profileId: string, listingId: string): Promise<void> {
  const { error } = await supabase
    .from('user_favorites')
    .upsert({ profile_id: profileId, listing_id: listingId }, { onConflict: 'profile_id,listing_id' });
  if (error) throw error;
}

export async function removeServerFavorite(profileId: string, listingId: string): Promise<void> {
  const { error } = await supabase
    .from('user_favorites')
    .delete()
    .eq('profile_id', profileId)
    .eq('listing_id', listingId);
  if (error) throw error;
}
