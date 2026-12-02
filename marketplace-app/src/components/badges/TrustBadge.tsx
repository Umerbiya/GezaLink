import { ShieldCheck } from 'lucide-react-native';
import { Text, View } from 'react-native';

import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { TrustBadgeName } from './badge-meta';

export interface TrustBadgeProps {
  badge: TrustBadgeName;
  /** The translated name, "Verified Owner". */
  label: string;
  /** What it means and who checked it: "ID checked by Gezalink". Read by assistive technology. */
  tooltip: string;
  /** `overlay` on a photo (a translucent dark fill, white text), `inline` on a surface (the `trust` tint). */
  variant?: 'inline' | 'overlay';
  size?: 'sm' | 'md';
  /** Icon only (a crowded card): the label stays in the accessible name. */
  iconOnly?: boolean;
  className?: string;
}

/**
 * A trust badge (D17): a shield with a check, in the `trust` colour. The ONLY badge that may carry the word "verified" and the
 * only one with this icon, so a seeker can tell a document check from a plan or a boost at a glance. It is a projection of an
 * approved verification: there is nothing to tap, and no way to make one appear without the row.
 */
export function TrustBadge({ badge, label, tooltip, variant = 'inline', size = 'md', iconOnly = false, className }: TrustBadgeProps) {
  const colors = useThemeColors();
  const overlay = variant === 'overlay';
  const iconSize = size === 'sm' ? 12 : 14;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${label}. ${tooltip}`}
      testID={`trust-badge-${badge}`}
      className={cn(
        'flex-row items-center gap-1 rounded-badge',
        size === 'sm' ? 'px-2 py-0.5' : 'px-2.5 py-1',
        overlay ? 'bg-black/45' : 'bg-trust-bg',
        className,
      )}
    >
      <ShieldCheck size={iconSize} color={overlay ? colors.white : colors.trust.text} strokeWidth={2.5} />
      {iconOnly ? null : (
        <Text className={cn('font-semibold', size === 'sm' ? 'text-[11px]' : 'text-[12px]', overlay ? 'text-white' : 'text-trust-text')}>{label}</Text>
      )}
    </View>
  );
}
