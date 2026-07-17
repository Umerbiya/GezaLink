import { Shield, CheckCircle2, Star, AlertTriangle, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export { formatETB } from '@/lib/utils';

// Broker-specific presentational pieces, following the same pattern as
// components/users/user-meta.tsx (shared badges/avatar/date helpers live
// there and are reused here directly rather than duplicated).

export const TIER_LABELS: Record<string, string> = {
  standard: 'Standard',
  verified: 'Verified',
  premium: 'Premium',
};

const TIER_META: Record<string, { className: string; icon: React.ComponentType<{ className?: string }> }> = {
  standard: {
    className: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20',
    icon: Shield,
  },
  verified: {
    className: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400',
    icon: CheckCircle2,
  },
  premium: {
    className: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
    icon: Star,
  },
};

export function TierBadge({ tier, className }: { tier: string; className?: string }) {
  const meta = TIER_META[tier] ?? TIER_META.standard;
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={cn('font-medium capitalize', meta.className, className)}>
      <Icon className="h-3 w-3" />
      {TIER_LABELS[tier] ?? tier}
    </Badge>
  );
}

export function ComplianceBadge({ flagged, className }: { flagged: boolean; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'font-medium',
        flagged
          ? 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400'
          : 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
        className
      )}
    >
      {flagged ? <AlertTriangle className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
      {flagged ? 'Flagged' : 'Clear'}
    </Badge>
  );
}

