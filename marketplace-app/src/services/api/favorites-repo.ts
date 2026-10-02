import { apiClient } from '@/lib/api';

/**
 * Favorites via `GET|PUT|DELETE /v1/favorites[/:listingId]`
 * (`apps/api/src/routes/v1/direct-reads.ts`). The server is the single source of
 * truth — the app requires sign-in, so there is no guest/on-device cache.
 * `listing_id` is a UUID FK to `listings`; favoriting a listing that isn't a real
 * DB row (e.g. sample-data fallback) will fail the FK, which the provider
 * swallows and reconciles on the next server fetch.
 */

export async function fetchServerFavorites(): Promise<string[]> {
  const { data, error } = await apiClient.request<string[]>('GET', '/favorites');
  if (error) throw error;
  return data ?? [];
}

/**
 * `profileId` is kept as a parameter (unchanged signature — see
 * `providers/favorites-provider.tsx`'s call site) but is no longer sent: the
 * server derives the caller from the session (`PUT /favorites/:listingId` takes
 * no body), matching `direct-reads.ts`'s comment that a forged `profile_id` in
 * the body would make RLS the only thing standing between a request and another
 * user's favorites — so it isn't accepted at all.
 */
export async function addServerFavorite(_profileId: string, listingId: string): Promise<void> {
  const { error } = await apiClient.request('PUT', `/favorites/${listingId}`);
  if (error) throw error;
}

export async function removeServerFavorite(_profileId: string, listingId: string): Promise<void> {
  const { error } = await apiClient.request('DELETE', `/favorites/${listingId}`);
  if (error) throw error;
}
