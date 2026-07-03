import { supabase } from '@/lib/supabase';

/**
 * Supabase-backed favorites (table `user_favorites`, RLS scoped to auth.uid()).
 *
 * NOTE: `listing_id` is a UUID FK to `listings`. Until real listings are seeded
 * and the app reads them from Supabase, writes with mock ids fail — callers treat
 * these as best-effort and keep the on-device copy as the source of truth.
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
