import { apiClient } from '@/lib/api';
import type { AppointmentAdvisor, AppointmentCancelReason } from '@/types/appointment';

/**
 * A signed-in customer's appointment (a showing_request) as returned by the
 * `get_my_appointments` RPC. One row per showing, keyed by the customer — see
 * db/2026-10-03-showings-customer.sql for the v2 shape.
 */
export interface ServerAppointment {
  serverId: string;
  /** Legacy status string — read only as a fallback for a row with no `statusV2`. */
  status: string;
  statusV2: string | null;
  cancelReason: AppointmentCancelReason | null;
  advisor: AppointmentAdvisor | null;
  executorName: string | null;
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
  status_v2: string | null;
  cancel_reason: AppointmentCancelReason | null;
  advisor: { name: string | null; phone: string | null } | null;
  executor_name: string | null;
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
  const { data, error } = await apiClient.call<ServerAppointmentRow[]>('get_my_appointments');
  if (error) throw error;
  const rows = data ?? [];
  return rows.map((r) => ({
    serverId: r.server_id,
    status: r.status,
    statusV2: r.status_v2 ?? null,
    cancelReason: r.cancel_reason ?? null,
    advisor: r.advisor ? { name: r.advisor.name ?? null, phone: r.advisor.phone ?? null } : null,
    executorName: r.executor_name ?? null,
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
