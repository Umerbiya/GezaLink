/**
 * How the owner page labels a listing (P4.6, audit A4; the v2 `ListingStatus` since S2.3).
 *
 * Maps every member of the enum to a key in the `owner` message namespace. `rejected` is shown as "Changes
 * requested": the lister must see what to do, not a verdict.
 *
 * Pure, so a test can walk all 12 statuses against both message files.
 */

export const LISTING_STATUSES = [
  'draft',
  'pending_payment',
  'pending_review',
  'active',
  'paused',
  'under_offer',
  'rented',
  'sold',
  'expired',
  'rejected',
  'removed',
  'archived',
] as const;
export type ListingStatusValue = (typeof LISTING_STATUSES)[number];

/** Keys inside the `owner` message namespace. */
export const OWNER_STATUS_KEY: Record<ListingStatusValue, string> = {
  draft: 'statusDraft',
  pending_payment: 'statusPendingPayment',
  pending_review: 'statusPendingReview',
  active: 'statusActive',
  paused: 'statusPaused',
  under_offer: 'statusUnderOffer',
  rented: 'statusRented',
  sold: 'statusSold',
  expired: 'statusExpired',
  rejected: 'statusChangesRequested',
  removed: 'statusRemoved',
  archived: 'statusArchived',
};

export const OWNER_CHANGES_REQUESTED_KEY = 'statusChangesRequested';

export function ownerStatusKey(status: string, _rejectionReason?: string | null): string | null {
  void _rejectionReason;
  return (OWNER_STATUS_KEY as Record<string, string>)[status] ?? null;
}

export type OwnerBadgeVariant = 'default' | 'secondary' | 'outline' | 'destructive';

export function ownerStatusVariant(status: string, _rejectionReason?: string | null): OwnerBadgeVariant {
  void _rejectionReason;
  switch (status) {
    case 'active':
      return 'default';
    case 'pending_payment':
    case 'pending_review':
    case 'under_offer':
      return 'secondary';
    case 'expired':
    case 'rejected':
    case 'removed':
      return 'destructive';
    default:
      return 'outline';
  }
}

/** Deep link into the owner's own listing in the GezaLink app (marketplace-app `owner/[id]`). */
export function ownerAppLink(listingId: string): string {
  return `gezalink://owner/${encodeURIComponent(listingId)}`;
}
