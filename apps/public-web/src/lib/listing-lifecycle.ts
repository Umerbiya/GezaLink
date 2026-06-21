function differenceInDays(dateLeft: Date, dateRight: Date): number {
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.floor((dateLeft.getTime() - dateRight.getTime()) / msPerDay);
}

export type LifecycleStatus = {
  label: string;
  sublabel: string;
  colorClass: string;         // badge bg + text
  borderColorClass: string;   // row border accent
  showRenew: boolean;
  urgency: 'green' | 'amber' | 'red' | 'critical' | 'none';
};

export function computeLifecycleStatus(listing: {
  status: string;
  expires_at: Date | string | null;
  is_demoted: boolean;
  is_boosted: boolean;
}): LifecycleStatus {
  // Only active/expired listings have a lifecycle ticker
  if (listing.status !== 'active' && listing.status !== 'expired') {
    return {
      label: listing.status.replace(/_/g, ' '),
      sublabel: '',
      colorClass: listing.status === 'draft'
        ? 'bg-slate-100 text-slate-600'
        : listing.status === 'pending_verification'
        ? 'bg-amber-100 text-amber-700'
        : listing.status === 'closed'
        ? 'bg-rose-100 text-rose-700'
        : 'bg-slate-100 text-slate-600',
      borderColorClass: '',
      showRenew: false,
      urgency: 'none',
    };
  }

  const now = new Date();
  const expiresAt = listing.expires_at ? new Date(listing.expires_at) : null;
  const daysUntilExpiry = expiresAt ? differenceInDays(expiresAt, now) : null;

  if (listing.is_boosted) {
    // Boosted listings still show lifecycle below
  }

  // Green: renewed < 20 days ago
  if (daysUntilExpiry !== null && daysUntilExpiry > 10 && !listing.is_demoted) {
    return {
      label: 'Active',
      sublabel: `${daysUntilExpiry} days remaining`,
      colorClass: 'bg-emerald-100 text-emerald-700',
      borderColorClass: 'border-l-emerald-400',
      showRenew: false,
      urgency: 'green',
    };
  }

  // Amber: 10–20 days left (renew soon)
  if (daysUntilExpiry !== null && daysUntilExpiry <= 10 && daysUntilExpiry > 0 && !listing.is_demoted) {
    return {
      label: 'Renew soon',
      sublabel: `${daysUntilExpiry} days before demotion`,
      colorClass: 'bg-amber-100 text-amber-700',
      borderColorClass: 'border-l-amber-400',
      showRenew: true,
      urgency: 'amber',
    };
  }

  // Red: demoted
  if (listing.is_demoted && daysUntilExpiry !== null && daysUntilExpiry > 0) {
    return {
      label: 'Demoted',
      sublabel: 'Renew now to restore position',
      colorClass: 'bg-rose-100 text-rose-700',
      borderColorClass: 'border-l-rose-400',
      showRenew: true,
      urgency: 'red',
    };
  }

  // Critical: about to expire
  if (daysUntilExpiry !== null && daysUntilExpiry <= 0) {
    return {
      label: 'Expires now',
      sublabel: 'Renew immediately',
      colorClass: 'bg-rose-200 text-rose-800',
      borderColorClass: 'border-l-rose-600',
      showRenew: true,
      urgency: 'critical',
    };
  }

  // Default active with no expiry set
  return {
    label: 'Active',
    sublabel: '',
    colorClass: 'bg-emerald-100 text-emerald-700',
    borderColorClass: '',
    showRenew: false,
    urgency: 'green',
  };
}
