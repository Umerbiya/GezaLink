import * as Location from 'expo-location';

import type { ShowingOutcome } from '@/types';
import { rpc } from './rpc';

export interface ShowingDetail {
  id: string;
  status: string;
  outcome: ShowingOutcome | null;
  started_at: string | null;
  code_verified: boolean;
  scheduled_at: string | null;
  lead_id: string | null;
  lead_ref: string | null;
  listing_id: string | null;
  property_title: string | null;
  tenant_name: string | null;
  tenant_phone: string | null;
}

export function getShowing(showingId: string) {
  return rpc<ShowingDetail>('get_broker_showing', { p_showing_id: showingId });
}

/** Captures GPS (best-effort) and starts the showing (pr-broker §10.1). */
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
  return rpc<{ started_at: string; located: boolean }>('start_broker_showing', {
    p_showing_id: showingId,
    p_lat: lat,
    p_lng: lng,
  });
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
