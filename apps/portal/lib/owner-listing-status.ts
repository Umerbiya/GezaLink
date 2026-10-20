/**
 * How the owner page labels a listing (P4.6, audit A4).
 *
 * Keys the page used before (`pending_review`, `rejected`) are not `ListingStatus`
 * values, so most real statuses fell through to the raw enum text. This maps every
 * member of the enum, plus one derived state: a rejected listing is `draft` with a
 * `rejection_reason`, which the owner must see as "Changes requested", not "Draft".
 *
 * Pure, so a test can walk all 13 statuses against both message files.
 */

export const LISTING_STATUSES = [
  'draft',
  'active',
  'pending_verification',
  'rented',
  'sold',
  'expired',
  'closed',
  'under_offer',
  'reserved',
  'unavailable',
  'sold_outside_platform',
  'rented_outside_platform',
  'temporarily_closed',
] as const;
export type ListingStatusValue = (typeof LISTING_STATUSES)[number];

/** Keys inside the `owner` message namespace. */
export const OWNER_STATUS_KEY: Record<ListingStatusValue, string> = {
  draft: 'statusDraft',
  active: 'statusActive',
  pending_verification: 'statusPendingVerification',
  rented: 'statusRented',
  sold: 'statusSold',
  expired: 'statusExpired',
  closed: 'statusClosed',
  under_offer: 'statusUnderOffer',
  reserved: 'statusReserved',
  unavailable: 'statusUnavailable',
  sold_outside_platform: 'statusSoldOutside',
  rented_outside_platform: 'statusRentedOutside',
  temporarily_closed: 'statusTemporarilyClosed',
};

export const OWNER_CHANGES_REQUESTED_KEY = 'statusChangesRequested';

export function ownerStatusKey(status: string, rejectionReason?: string | null): string | null {
  if (status === 'draft' && rejectionReason?.trim()) return OWNER_CHANGES_REQUESTED_KEY;
  return (OWNER_STATUS_KEY as Record<string, string>)[status] ?? null;
}

export type OwnerBadgeVariant = 'default' | 'secondary' | 'outline' | 'destructive';

export function ownerStatusVariant(status: string, rejectionReason?: string | null): OwnerBadgeVariant {
  if (status === 'draft' && rejectionReason?.trim()) return 'destructive';
  switch (status) {
    case 'active':
      return 'default';
    case 'pending_verification':
    case 'under_offer':
    case 'reserved':
      return 'secondary';
    case 'expired':
    case 'closed':
    case 'unavailable':
      return 'destructive';
    default:
      return 'outline';
  }
}

/** Deep link into the owner's own listing in the GezaLink app (marketplace-app `owner/[id]`). */
export function ownerAppLink(listingId: string): string {
  return `gezalink://owner/${encodeURIComponent(listingId)}`;
}
