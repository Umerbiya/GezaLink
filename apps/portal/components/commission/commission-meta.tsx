// Shared constants for the commission module (rules + overrides), following the
// same pattern as components/brokers/broker-meta.tsx. Single source of truth so
// the versioned-rules manager and the override-proposal form can't drift apart
// on which ListingSource values are configurable.
//
// NOTE: must mirror every broker-facing ListingSource in schema.prisma (owner
// and subcity sourcing plus all three broker tiers) — omitting one here means
// a Super Admin can never set a CommissionRule for that source, which makes
// getEffectiveCommissionRule() fail and blocks deal-close (see transactions.ts).

export const CONTRACT_TYPES = ['rental', 'sale'] as const;
export type ContractTypeValue = (typeof CONTRACT_TYPES)[number];

export type ListingSourceValue =
  | 'owner_self_listed'
  | 'subcity_admin_sourced'
  | 'standard_broker_sourced'
  | 'verified_broker_sourced'
  | 'premium_broker_sourced';

export const LISTING_SOURCES: { value: ListingSourceValue; label: string }[] = [
  { value: 'owner_self_listed', label: 'Owner (self-listed)' },
  { value: 'subcity_admin_sourced', label: 'SubCity Admin' },
  { value: 'standard_broker_sourced', label: 'Standard Broker' },
  { value: 'verified_broker_sourced', label: 'Verified Broker' },
  { value: 'premium_broker_sourced', label: 'Premium Broker' },
];

export const humanizeSource = (s: string) => s.replace(/_/g, ' ');
