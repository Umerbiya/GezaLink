import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Listing-specific presentational pieces, following the same pattern as
// components/users/user-meta.tsx and components/brokers/broker-meta.tsx.

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  pending_payment: 'Pending Payment',
  pending_review: 'Pending Review',
  active: 'Active',
  paused: 'Paused',
  under_offer: 'Under Offer',
  rented: 'Rented',
  sold: 'Sold',
  expired: 'Expired',
  rejected: 'Rejected',
  removed: 'Removed',
  archived: 'Archived',
};

const MUTED = 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20';
const AMBER = 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400';
const RED = 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400';
const INDIGO = 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400';

const STATUS_META: Record<string, string> = {
  draft: MUTED,
  pending_payment: AMBER,
  pending_review: AMBER,
  active: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  paused: MUTED,
  under_offer: INDIGO,
  rented: INDIGO,
  sold: INDIGO,
  expired: RED,
  rejected: RED,
  removed: RED,
  archived: MUTED,
};

export function ListingStatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn('font-medium', STATUS_META[status] ?? STATUS_META.draft, className)}>
      {STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

export const CONSTRUCTION_STATUS_LABELS: Record<string, string> = {
  off_plan: 'Off-plan',
  under_construction: 'Under Construction',
  ready_to_move: 'Ready to Move',
};

export interface AmenityFlags {
  is_furnished: boolean;
  has_parking: boolean;
  has_generator: boolean;
  has_water_tank: boolean;
  has_elevator: boolean;
  has_security_guard: boolean;
  has_balcony_terrace: boolean;
}

export const AMENITY_LABELS: { key: keyof AmenityFlags; label: string }[] = [
  { key: 'is_furnished', label: 'Furnished' },
  { key: 'has_parking', label: 'Parking' },
  { key: 'has_generator', label: 'Generator' },
  { key: 'has_water_tank', label: 'Water Tank' },
  { key: 'has_elevator', label: 'Elevator' },
  { key: 'has_security_guard', label: 'Security Guard' },
  { key: 'has_balcony_terrace', label: 'Balcony / Terrace' },
];
