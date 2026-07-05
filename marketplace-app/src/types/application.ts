/**
 * Tenant-facing view of a submitted lead and its optional showing.
 * Mirrors project.md §4.3 (`Lead` + `ShowingRequest`) at the fields the app needs.
 */

/** Tenant-facing lead status (project.md §2.6.7). */
export type ApplicationStatus = 'pending' | 'reviewed' | 'rejected';

export type ShowingStatus = 'requested' | 'confirmed' | 'completed' | 'cancelled';

export interface ShowingRequest {
  id: string;
  /** Server `showing_requests.id` once synced for a signed-in user (project.md §4.3). */
  serverId?: string;
  /** Epoch ms the showing was requested. */
  requestedAt: number;
  /** ISO date (yyyy-mm-dd) the tenant proposed to visit. */
  preferredDate: string;
  /** Tenant-side confirmation (ShowingRequest.client_confirmed). */
  clientConfirmed: boolean;
  /** Owner/agent-side confirmation — set by the backend (false until confirmed). */
  ownerConfirmed: boolean;
  confirmedAt?: number;
  status: ShowingStatus;
}

export interface Application {
  id: string;
  listingId: string;
  // Snapshot so the row still renders if the listing later changes/disappears.
  listingTitle: string;
  listingImage: string;
  subcity: string;
  city: string;
  price: number;
  priceUnit: 'month' | 'sale';
  submittedAt: number;
  allowDirectCall: boolean;
  /** Contact channels were revealed on submit (project.md §2.6.4). */
  contactUnlocked: boolean;
  status: ApplicationStatus;
  showing?: ShowingRequest;
}

/** Fields captured when a lead is first recorded from the Contact Agent sheet. */
export type NewApplicationInput = Pick<
  Application,
  | 'listingId'
  | 'listingTitle'
  | 'listingImage'
  | 'subcity'
  | 'city'
  | 'price'
  | 'priceUnit'
  | 'allowDirectCall'
>;
