/**
 * Tenant-facing appointment types (showings / property viewings).
 * Replaces the old application.ts types — now appointment-centric.
 */

export type AppointmentStatus = 'upcoming' | 'completed' | 'cancelled';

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
  status: AppointmentStatus;
  /** Whether the client has confirmed attendance. */
  clientConfirmed: boolean;
  /** Whether the owner/agent confirmed the viewing. */
  ownerConfirmed: boolean;
  /** Server-side showing_request.id if synced. */
  serverId?: string;
}
