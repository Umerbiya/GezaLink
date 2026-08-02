import { supabase } from '@/lib/supabase';

/**
 * Files a tenant report against a listing via the `report_listing` RPC
 * (SECURITY DEFINER; anonymous reports are allowed). `reasons` are the selected
 * common-issue keys; `note` is the optional free-text description. Throws on
 * failure so the caller can surface an error.
 */
export async function reportListing(
  listingId: string,
  reasons: string[],
  note?: string,
): Promise<void> {
  const trimmed = note?.trim() || null;
  const { error } = await supabase.rpc('report_listing', {
    p_listing_id: listingId,
    p_reasons: reasons,
    p_note: trimmed,
  });
  if (error) throw error;
}
