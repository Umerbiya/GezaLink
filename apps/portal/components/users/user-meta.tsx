import { ShieldCheck, ShieldAlert, ShieldX, UserCheck, UserX } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Single source of truth for role/status/verification labels, colors, and the
// small presentational pieces (avatar, badges) shared between the list and
// detail views. Centralized here instead of duplicated per-component so the
// same pattern is easy to copy for other entities (brokers, listings).
// ---------------------------------------------------------------------------

export const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  city_admin: 'City Admin',
  subcity_admin: 'SubCity Admin',
  city_finance: 'City Finance',
  // Display label only — the enum value, every role check and the database stay
  // `call_center_agent`. Renamed (advisor-role plan §10, decision 3) because both
  // roles now appear side by side on this screen and "Call Center" read as the
  // umbrella for both jobs. Intake takes the first call and qualifies; the
  // Advisor owns the negotiation that follows.
  call_center_agent: 'Intake Agent',
  advisor: 'Advisor',
  local_broker: 'Local Broker',
  direct_owner: 'Property Owner',
  tenant: 'Tenant',
};

const ROLE_COLORS: Record<string, string> = {
  super_admin: 'bg-purple-500/10 text-purple-600 border-purple-500/20 dark:text-purple-400',
  city_admin: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400',
  subcity_admin: 'bg-cyan-500/10 text-cyan-600 border-cyan-500/20 dark:text-cyan-400',
  city_finance: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  call_center_agent: 'bg-blue-500/10 text-blue-600 border-blue-500/20 dark:text-blue-400',
  advisor: 'bg-violet-500/10 text-violet-600 border-violet-500/20 dark:text-violet-400',
  local_broker: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  direct_owner: 'bg-teal-500/10 text-teal-600 border-teal-500/20 dark:text-teal-400',
  tenant: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20',
};

const VERIFICATION_META: Record<
  string,
  { label: string; className: string; icon: React.ComponentType<{ className?: string }> }
> = {
  verified: {
    label: 'Verified',
    className: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
    icon: ShieldCheck,
  },
  pending: {
    label: 'Pending',
    className: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
    icon: ShieldAlert,
  },
  unverified: {
    label: 'Unverified',
    className: 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20',
    icon: ShieldX,
  },
  rejected: {
    label: 'Rejected',
    className: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
    icon: ShieldX,
  },
};

export function RoleBadge({ role, className }: { role: string; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn('font-medium', ROLE_COLORS[role] ?? ROLE_COLORS.tenant, className)}
    >
      {ROLE_LABELS[role] ?? role}
    </Badge>
  );
}

export function StatusBadge({ active, className }: { active: boolean; className?: string }) {
  const Icon = active ? UserCheck : UserX;
  return (
    <Badge
      variant="outline"
      className={cn(
        'font-medium',
        active
          ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400'
          : 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
        className
      )}
    >
      <Icon className="h-3 w-3" />
      {active ? 'Active' : 'Deactivated'}
    </Badge>
  );
}

export function VerificationBadge({ status, className }: { status: string; className?: string }) {
  const meta = VERIFICATION_META[status] ?? VERIFICATION_META.unverified;
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={cn('font-medium', meta.className, className)}>
      <Icon className="h-3 w-3" />
      {meta.label}
    </Badge>
  );
}

const AVATAR_GRADIENTS = [
  'from-indigo-500 to-blue-500',
  'from-emerald-500 to-teal-500',
  'from-amber-500 to-orange-500',
  'from-purple-500 to-fuchsia-500',
  'from-cyan-500 to-sky-500',
  'from-rose-500 to-pink-500',
];

function gradientFor(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

export function UserAvatar({
  id,
  name,
  size = 'default',
  className,
}: {
  id: string;
  name: string;
  size?: 'sm' | 'default' | 'lg';
  className?: string;
}) {
  const sizeClass = size === 'lg' ? 'size-20' : size === 'sm' ? 'size-8' : 'size-9';
  const textClass = size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-xs' : 'text-sm';
  return (
    <Avatar className={cn(sizeClass, className)}>
      <AvatarFallback
        className={cn(
          'bg-gradient-to-br font-semibold text-white',
          textClass,
          gradientFor(id || name)
        )}
      >
        {name.charAt(0).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}

export function formatDate(d: Date | string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateShort(d: Date | string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
