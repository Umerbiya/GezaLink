/**
 * Tenant-facing appointment types (showings / property viewings).
 * Replaces the old application.ts types — now appointment-centric.
 */

export type AppointmentStatus = 'upcoming' | 'completed' | 'cancelled';

/**
 * The showing's v2 lifecycle (`showing_requests.status_v2`) — drives the stage stepper.
 * The old `dispatched` / `scheduled` stages collapsed into `confirmed`; `bypassed` became
 * `cancelled` with a `cancel_reason`; a customer who did not attend is `no_show`.
 */
export type AppointmentRawStatus =
  | 'requested'
  | 'confirmed'
  | 'in_progress' // the executor pressed "Start Showing" and is on-site
  | 'completed'
  | 'cancelled'
  | 'no_show';

/** Why a showing was cancelled (`showing_requests.cancel_reason`). */
export type AppointmentCancelReason =
  | 'customer_cancelled'
  | 'owner_cancelled'
  | 'executor_unavailable'
  | 'listing_unavailable'
  | 'requirement_closed'
  | 'bypassed';

/** The customer's advisor — the requirement's current advisor. */
export interface AppointmentAdvisor {
  name: string | null;
  phone: string | null;
}

export type AppointmentType = 'property_viewing';

export interface Appointment {
  id: string;
  listingId: string;
  listingTitle: string;
  listingImage: string;
  subcity: string;
  city: string;
  /** Epoch ms of the scheduled viewing time. */
  scheduledAt: number;
  /** 'property_viewing' for now — extensible. */
  type: AppointmentType;
  /** Coarse bucket used for the Upcoming/Completed/Cancelled tabs. */
  status: AppointmentStatus;
  /** Exact server-side stage — used for the detail page's stepper and messaging. */
  rawStatus: AppointmentRawStatus;
  /** Whether the client has confirmed attendance. */
  clientConfirmed: boolean;
  /** Whether the owner/agent confirmed the viewing. */
  ownerConfirmed: boolean;
  /** Set when `rawStatus` is `cancelled`; null otherwise. */
  cancelReason: AppointmentCancelReason | null;
  /** The customer's advisor for this viewing's requirement; null until one is assigned. */
  advisor: AppointmentAdvisor | null;
  /** Who is assigned to show the property (the advisor, a broker, a sub-city admin…). */
  executorName: string | null;
  /** Server-side showing_request.id if synced. */
  serverId: string;
  /** Listing price, ETB (monthly or sale — see `priceUnit`). */
  price?: number;
  /** 'rent' | 'sale' as returned by the listing (mirrors Property['purpose']). */
  purpose?: string;
}
