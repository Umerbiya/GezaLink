import { apiClient } from '@/lib/api';

/**
 * Live negotiation-activity signal for tenant-facing "Deals"/listing-detail screens.
 * Backed by the safe aggregate RPC `get_public_offer_counts` (db/2026-08-06-listing-deals.sql) —
 * no PII, counts only currently-open negotiations. Batched: call once with every listing
 * id a screen needs a count for, not once per card.
 */

interface OfferCountRow {
  listing_id: string;
  offer_count: number;
}

export async function fetchActiveOfferCounts(listingIds: string[]): Promise<Map<string, number>> {
  if (listingIds.length === 0) return new Map();
  const { data, error } = await apiClient.call<OfferCountRow[]>('get_public_offer_counts', {
    p_listing_ids: listingIds,
  });
  if (error) throw error;
  const rows = data ?? [];
  return new Map(rows.map((r) => [r.listing_id, r.offer_count]));
}
