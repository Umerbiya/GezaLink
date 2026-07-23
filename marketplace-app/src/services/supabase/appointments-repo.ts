import { supabase } from '@/lib/supabase';

/**
 * A signed-in tenant's appointment (a showing_request) as returned by the
 * `get_my_appointments` RPC. One row per showing — see
 * db/2026-07-23-my-appointments.sql for why this replaced the lead-centric feed.
 */
export interface ServerAppointment {
  serverId: string;
  status: string;
  clientConfirmed: boolean;
  ownerConfirmed: boolean;
  scheduledAt: string | null;
  listingId: string;
  listingTitle: string;
  subcity: string;
  city: string;
  price: number;
  purpose: string;
  coverImage: string | null;
}

interface ServerAppointmentRow {
  server_id: string;
  status: string;
  client_confirmed: boolean;
  owner_confirmed: boolean;
  scheduled_at: string | null;
  listing_id: string;
  listing_title: string;
  subcity: string;
  city: string;
  price: string | number;
  purpose: string;
  cover_image: string | null;
}

export async function fetchServerAppointments(): Promise<ServerAppointment[]> {
  const { data, error } = await supabase.rpc('get_my_appointments');
  if (error) throw error;
  const rows = (data as ServerAppointmentRow[]) ?? [];
  return rows.map((r) => ({
    serverId: r.server_id,
    status: r.status,
    clientConfirmed: !!r.client_confirmed,
    ownerConfirmed: !!r.owner_confirmed,
    scheduledAt: r.scheduled_at,
    listingId: r.listing_id,
    listingTitle: r.listing_title,
    subcity: r.subcity,
    city: r.city,
    price: Number(r.price),
    purpose: r.purpose,
    coverImage: r.cover_image,
  }));
}
