import { Text, View } from 'react-native';

import { cn } from '@/lib/cn';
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
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${label}. ${tooltip}`}
      testID={`status-badge-${badge}`}
      className={cn('flex-row items-center rounded-badge bg-card-border', size === 'sm' ? 'px-2 py-0.5' : 'px-2.5 py-1', className)}
    >
      <Text className={cn('font-semibold text-ink-secondary', size === 'sm' ? 'text-[11px]' : 'text-[12px]')}>{label}</Text>
    </View>
  );
}
