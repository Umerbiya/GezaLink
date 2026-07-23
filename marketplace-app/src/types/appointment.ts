/**
 * Tenant-facing appointment types (showings / property viewings).
 * Replaces the old application.ts types — now appointment-centric.
 */

export type AppointmentStatus = 'upcoming' | 'completed' | 'cancelled';

/** Raw `showing_requests.status` value from the server — drives the stage stepper. */
export type AppointmentRawStatus =
  | 'requested'
  | 'dispatched'
  | 'scheduled' // a viewing slot has been assigned on the rep's calendar
  | 'confirmed'
  | 'in_progress' // the rep pressed "Start Showing" and is on-site
  | 'completed'
  | 'cancelled'
  | 'bypassed';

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
  /** Server-side showing_request.id if synced. */
  serverId: string;
  /** Listing price, ETB (monthly or sale — see `priceUnit`). */
  price?: number;
  /** 'rent' | 'sale' as returned by the listing (mirrors Property['purpose']). */
  purpose?: string;
}
