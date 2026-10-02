import { apiClient } from '@/lib/api';

/**
 * Server-side showings for the signed-in user (project.md §4.3), via SECURITY DEFINER
 * RPCs that scope everything to `client_id = auth.uid()`.
 */

export interface ServerShowing {
  showingId: string;
  status: string;
  ownerConfirmed: boolean;
}

export async function serverRequestShowing(
  listingId: string,
  preferredDate: string,
): Promise<ServerShowing> {
  const { data, error } = await apiClient.call<{
    showing_id: string;
    status: string;
    owner_confirmed: boolean;
  }>('request_showing', {
    p_listing_id: listingId,
    p_preferred_date: preferredDate,
  });
  if (error) throw error;
  const r = data as { showing_id: string; status: string; owner_confirmed: boolean };
  return { showingId: r.showing_id, status: r.status, ownerConfirmed: r.owner_confirmed };
}

export async function serverConfirmShowing(showingId: string): Promise<void> {
  const { error } = await apiClient.call('confirm_showing', { p_showing_id: showingId });
  if (error) throw error;
}

export async function serverCancelShowing(showingId: string): Promise<void> {
  const { error } = await apiClient.call('cancel_showing', { p_showing_id: showingId });
  if (error) throw error;
}
