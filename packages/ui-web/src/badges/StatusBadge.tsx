import { cn } from '../utils';
import type { StatusBadgeName } from './badge-meta';

export interface StatusBadgeProps {
  badge: StatusBadgeName;
  /** The translated name, "Pro member". Never contains "verified". */
  label: string;
  tooltip: string;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * A status badge (D17): from a plan, a boost or activity. A neutral pill with no icon and no `trust` colour, and never the word
 * "verified", so it cannot be read as a check that somebody made. It ends with the plan or boost, or is recomputed daily.
 */
export function StatusBadge({ badge, label, tooltip, size = 'md', className }: StatusBadgeProps) {
  return (
    <span
      data-badge-family="status"
      data-badge={badge}
      title={tooltip}
      aria-label={`${label}. ${tooltip}`}
      role="img"
      className={cn(
        'inline-flex w-fit shrink-0 items-center rounded-full border border-border bg-muted font-medium text-muted-foreground',
        size === 'sm' ? 'h-5 px-2 text-xs' : 'h-6 px-2.5 text-xs',
        className,
      )}
    >
      <span aria-hidden>{label}</span>
    </span>
  );
}
