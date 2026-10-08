import { apiClient } from '@/lib/api';

/**
 * Server-side showings for the signed-in customer, via SECURITY DEFINER RPCs that
 * authorize through the caller's customer record (`_actor_customer()`).
 *
 */

export async function serverConfirmShowing(showingId: string): Promise<void> {
  const { error } = await apiClient.call('confirm_showing', { p_showing_id: showingId });
  if (error) throw error;
}

/** Cancels a showing that has not started. Raises `showing_not_cancellable` once it has. */
export async function serverCancelShowing(showingId: string): Promise<void> {
  const { error } = await apiClient.call('cancel_showing', { p_showing_id: showingId });
  if (error) throw error;
}
