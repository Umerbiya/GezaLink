import type { BrokerTier, CommissionStatus, ListingStatus, SlotType } from '@/types';

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function tierLabel(tier: BrokerTier | null | undefined): string {
  switch (tier) {
    case 'premium':
      return 'Premium Broker';
    case 'verified':
      return 'Verified Broker';
    case 'standard':
      return 'Standard Broker';
    default:
      return 'Broker';
  }
}

export const LISTING_STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  active: 'Active',
  pending_verification: 'Pending Approval',
  rejected: 'Rejected',
  rented: 'Rented',
  sold: 'Sold',
  expired: 'Expired',
  closed: 'Suspended by Admin',
  reserved: 'Reserved (Offer Accepted)',
  unavailable: 'Unavailable',
  sold_outside_platform: 'Sold Outside Platform',
  rented_outside_platform: 'Rented Outside Platform',
  temporarily_closed: 'Temporarily Closed',
};

export function listingStatusTone(status: ListingStatus | string): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'active':
      return 'success';
    case 'pending_verification':
    case 'reserved':
      return 'warning';
    case 'rejected':
    case 'closed':
      return 'danger';
    default:
      return 'neutral';
  }
}

export const COMMISSION_STATUS_LABEL: Record<string, string> = {
  pending: 'Unpaid',
  approved: 'Unpaid',
  payment_submitted: 'Payment Submitted',
  rejected: 'Rejected',
  settled: 'Paid',
};

export function commissionTone(status: CommissionStatus | null): 'success' | 'warning' | 'neutral' {
  if (status === 'settled') return 'success';
  if (status === 'payment_submitted') return 'warning';
  return 'neutral';
}

export const SLOT_LABEL: Record<SlotType, string> = {
  available: 'Available',
  showing_scheduled: 'Showing Scheduled',
  personal_time: 'Personal Time',
  company_activity: 'Company Activity',
  completed: 'Completed',
};

export const OUTCOME_LABEL: Record<string, string> = {
  interested: 'Interested',
  not_interested: 'Not Interested',
  needs_follow_up: 'Needs Follow-up',
  owner_cancelled: 'Owner Cancelled',
  tenant_did_not_attend: 'No Show',
};

// Matches packages/database/prisma/schema.prisma's PropertyType enum (order + values).
export const PROPERTY_TYPES = [
  { value: 'house', label: 'House' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'condo', label: 'Condo' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'land', label: 'Land' },
];

export const CONSTRUCTION_STATUS_OPTIONS = [
  { value: 'ready_to_move', label: 'Move-In Ready' },
  { value: 'under_construction', label: 'Under Construction' },
  { value: 'off_plan', label: 'Off Plan' },
];



export const AMENITIES = [
  'Parking',
  'Generator',
  'Water Tank',
  'Elevator',
  'Security Guard',
  'Balcony / Terrace',
  'Furnished',
];

// Full label map, including legacy values (telebirr/chapa) kept only for
// displaying historical deals — new Deal Closure forms use a local 3-option
// choice list (Bank Transfer/Wallet/Cash) instead, see close-deal/[offerId].tsx.
export const PAYMENT_METHODS = [
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'telebirr', label: 'Telebirr' },
  { value: 'chapa', label: 'Chapa' },
  { value: 'cash', label: 'Cash' },
  { value: 'wallet', label: 'Wallet' },
];
