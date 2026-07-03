import { supabase } from '@/lib/supabase';

/** A signed-in user's application as returned by the get_my_applications RPC (C3). */
export interface ServerApplication {
  leadId: string;
  listingId: string;
  listingTitle: string;
  subcity: string;
  city: string;
  price: number;
  purpose: string;
  coverImage: string | null;
  submittedAt: string;
  allowDirectCall: boolean;
  status: string;
  showing: {
    serverId: string;
    status: string;
    clientConfirmed: boolean;
    ownerConfirmed: boolean;
    scheduledAt: string | null;
  } | null;
}

interface ServerApplicationRow {
  lead_id: string;
  listing_id: string;
  listing_title: string;
  subcity: string;
  city: string;
  price: string | number;
  purpose: string;
  cover_image: string | null;
  submitted_at: string;
  allow_direct_call: boolean;
  status: string;
  showing: {
    server_id: string;
    status: string;
    client_confirmed: boolean;
    owner_confirmed: boolean;
    scheduled_at: string | null;
  } | null;
}

export async function fetchServerApplications(): Promise<ServerApplication[]> {
  const { data, error } = await supabase.rpc('get_my_applications');
  if (error) throw error;
  const rows = (data as ServerApplicationRow[]) ?? [];
  return rows.map((r) => ({
    leadId: r.lead_id,
    listingId: r.listing_id,
    listingTitle: r.listing_title,
    subcity: r.subcity,
    city: r.city,
    price: Number(r.price),
    purpose: r.purpose,
    coverImage: r.cover_image,
    submittedAt: r.submitted_at,
    allowDirectCall: !!r.allow_direct_call,
    status: r.status,
    showing: r.showing
      ? {
          serverId: r.showing.server_id,
          status: r.showing.status,
          clientConfirmed: !!r.showing.client_confirmed,
          ownerConfirmed: !!r.showing.owner_confirmed,
          scheduledAt: r.showing.scheduled_at,
        }
      : null,
  }));
}
