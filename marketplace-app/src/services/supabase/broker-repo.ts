import { supabase } from '@/lib/supabase';
import type { BrokerDashboard, BrokerStatus } from '@/types/listing-management';

/**
 * Broker hub RPCs (see db/2026-07-05-owner-broker-self-listing.sql). Brokers are
 * activated by an admin, so the mobile app can only: read broker standing, submit
 * an application, and — once activated — read a lightweight dashboard.
 */

const ERROR_MESSAGES: Record<string, string> = {
  unauthenticated: 'Please sign in again to continue.',
  already_broker: "You're already a broker.",
  invalid_sub_city: 'Choose a valid location.',
  application_pending: 'You already have a pending application.',
};

export function friendlyBrokerError(err: unknown): string {
  const message =
    err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : '';
  return ERROR_MESSAGES[message] ?? 'Something went wrong. Please try again.';
}

/** The caller's role and most-recent broker-application status. */
export async function fetchBrokerStatus(): Promise<BrokerStatus> {
  const { data, error } = await supabase.rpc('get_broker_status');
  if (error) throw error;
  const r = (data as { role: string | null; application_status: string | null }) ?? {
    role: null,
    application_status: null,
  };
  return {
    role: r.role,
    applicationStatus: (r.application_status as BrokerStatus['applicationStatus']) ?? null,
  };
}

/** Submit a broker application; returns the application status ('pending'). */
export async function applyForBroker(
  phone: string,
  subCityId: string,
  note?: string,
): Promise<string> {
  const { data, error } = await supabase.rpc('apply_for_broker', {
    p_phone: phone.trim(),
    p_sub_city_id: subCityId,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
  return data as string;
}

/** Read the broker dashboard; `null` when the caller is not an active broker. */
export async function fetchBrokerDashboard(): Promise<BrokerDashboard | null> {
  const { data, error } = await supabase.rpc('get_broker_dashboard');
  if (error) throw error;
  if (!data) return null;
  const r = data as {
    full_name: string;
    tier: string;
    subcity_name: string;
    performance_rating: string;
    compliance_flag: boolean;
    active_listings: number;
    pending_listings: number;
    draft_listings: number;
  };
  return {
    fullName: r.full_name,
    tier: r.tier,
    subcityName: r.subcity_name,
    performanceRating: r.performance_rating,
    complianceFlag: r.compliance_flag,
    activeListings: r.active_listings,
    pendingListings: r.pending_listings,
    draftListings: r.draft_listings,
  };
}
