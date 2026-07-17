import { Star, Shield } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Listing-specific presentational pieces, following the same pattern as
// components/users/user-meta.tsx and components/brokers/broker-meta.tsx.

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  active: 'Active',
  pending_verification: 'Pending Approval',
  rented: 'Rented',
  sold: 'Sold',
  expired: 'Expired',
  closed: 'Closed',
  unavailable: 'Unavailable',
  sold_outside_platform: 'Sold Outside Platform',
  rented_outside_platform: 'Rented Outside Platform',
  temporarily_closed: 'Temporarily Closed',
};

const STATUS_META: Record<string, string> = {
  draft: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20',
  active: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  pending_verification: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  rented: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400',
  sold: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400',
  expired: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
  closed: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20',
  unavailable: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
  sold_outside_platform: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20',
  rented_outside_platform: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20',
  temporarily_closed: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
};

export function ListingStatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn('font-medium', STATUS_META[status] ?? STATUS_META.draft, className)}>
      {STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

export function ListingTierBadge({ tier, className }: { tier: string; className?: string }) {
  const isPremium = tier === 'tier_2_premium';
  const Icon = isPremium ? Star : Shield;
  return (
    <Badge
      variant="outline"
      className={cn(
        'font-medium',
        isPremium
          ? 'bg-purple-500/10 text-purple-600 border-purple-500/20 dark:text-purple-400'
          : 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400',
        className
      )}
    >
      <Icon className="h-3 w-3" />
      {isPremium ? 'Premium' : 'Free'}
    </Badge>
  );
}

export const SOURCE_LABELS: Record<string, string> = {
  subcity_admin_sourced: 'SubCity Admin',
  standard_broker_sourced: 'Standard Broker',
  premium_broker_sourced: 'Premium Broker',
  owner_self_listed: 'Owner',
};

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
