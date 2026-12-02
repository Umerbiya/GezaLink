import { ShieldCheck } from 'lucide-react';

import { cn } from '../utils';
import type { TrustBadgeName } from './badge-meta';

export interface TrustBadgeProps {
  badge: TrustBadgeName;
  /** The translated name, "Verified Owner". */
  label: string;
  /** What it means and who checked it: "ID checked by Gezalink". Shown on hover and read by assistive technology. */
  tooltip: string;
  /** `sm` for a listing card, `md` on a profile or a listing page. */
  size?: 'sm' | 'md';
  /** Icon only (a crowded card): the label stays in the accessible name. */
  iconOnly?: boolean;
  className?: string;
}

/**
 * A trust badge (D17): a shield with a check, in the `trust` colour. The ONLY badge that may carry the word "verified" and the
 * only one with this icon, so a seeker can tell a document check from a plan or a boost at a glance. It is a projection of an
 * approved verification, so there is nothing to click and no way to make one appear without the row.
 */
export function TrustBadge({ badge, label, tooltip, size = 'md', iconOnly = false, className }: TrustBadgeProps) {
  return (
    <span
      data-badge-family="trust"
      data-badge={badge}
      title={tooltip}
      aria-label={`${label}. ${tooltip}`}
      role="img"
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-trust/30 bg-trust-bg font-medium text-trust-text',
        size === 'sm' ? 'h-5 px-1.5 text-xs' : 'h-6 px-2 text-xs',
        iconOnly && 'px-1',
        className,
      )}
    >
      <ShieldCheck aria-hidden className={size === 'sm' ? 'size-3' : 'size-3.5'} />
      {iconOnly ? null : <span aria-hidden>{label}</span>}
    </span>
  );
}
