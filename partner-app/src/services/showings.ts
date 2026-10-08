import * as Location from 'expo-location';

import { apiClient } from '@/lib/api';
import type { ShowingOutcome } from '@/types';
import { rpc } from './rpc';

export interface ShowingDetail {
  id: string;
  /** Legacy status, kept in step with `status_v2` by the server until Stage 5.3. */
  status: string;
  status_v2?: string | null;
  outcome: ShowingOutcome | null;
  outcome_v2?: string | null;
  started_at: string | null;
  code_verified: boolean;
  scheduled_at: string | null;
  listing_id: string | null;
  property_title: string | null;
  requirement_id: string | null;
  /**
   * The requirement's accepted, non-backup offer on this listing — what the agreement and the
   * deal are keyed by. Null until an offer is accepted.
   */
  accepted_offer_id: string | null;
  /** The customer's first name. */
  tenant_name: string | null;
  /** Null until the customer's showing code has been verified. */
  tenant_phone: string | null;
  /** The customer's GezaLink advisor, for coordination. Absent when the caller IS the advisor. */
  advisor: { id: string; name: string | null; phone: string | null } | null;
  requirement: { occupants: number | null; move_in_from: string | null; move_in_to: string | null } | null;
}

export function getShowing(showingId: string) {
  return rpc<ShowingDetail>('get_broker_showing', { p_showing_id: showingId });
}

/** Captures GPS (best-effort), starts the showing, then notifies the tenant. */
export async function startShowing(showingId: string) {
  let lat: number | null = null;
  let lng: number | null = null;
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.granted) {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      lat = pos.coords.latitude;
      lng = pos.coords.longitude;
    }
  } catch {
    // GPS is best-effort; the showing still starts with a server timestamp.
  }

  const result = await rpc<{ started_at: string; located: boolean }>('start_broker_showing', {
    p_showing_id: showingId,
    p_lat: lat,
    p_lng: lng,
  });

  // On success: trigger SMS resend + Expo push to the tenant.
  // Best-effort — we never fail the start flow because of a notification error.
  if (!result.error) {
    apiClient.request('POST', `/showings/${showingId}/notify-started`).catch(() => {});
  }

  return result;
}

/** Verifies the 6-digit code the tenant received (pr-broker §10.2). */
export function verifyShowingCode(showingId: string, code: string) {
  return rpc<{ verified: boolean }>('verify_broker_showing_code', {
    p_showing_id: showingId,
    p_code: code.trim(),
  });
}

/** Records the post-showing outcome (pr-broker §10.3). */
export function completeShowing(showingId: string, outcome: ShowingOutcome, note?: string) {
  return rpc<{ ok: boolean }>('complete_broker_showing', {
    p_showing_id: showingId,
    p_outcome: outcome,
    p_note: note?.trim() || null,
  });
}
