import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { cn } from '@/lib/cn';

export type BadgeTone = 'brand' | 'gold' | 'glass' | 'glassDark' | 'neutral' | 'danger';

const toneStyles: Record<BadgeTone, { container: string; label: string }> = {
  brand: { container: 'bg-brand-primary', label: 'text-white' },
  gold: { container: 'bg-gold', label: 'text-white' },
  glass: { container: 'bg-card-bg/90', label: 'text-ink' },
  // Liquid-glass overlay for badges floating on top of photography. `backdrop-blur`
  // is a no-op in RN, but the translucent dark fill keeps white text legible on any
  // image without a full scrim.
  glassDark: { container: 'bg-black/45 backdrop-blur-md', label: 'text-white' },
  neutral: { container: 'bg-card-border', label: 'text-ink-secondary' },
  danger: { container: 'bg-danger', label: 'text-white' },
};

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: ReactNode;
  className?: string;
}

/** Compact status / category pill used on cards and detail headers. */
export function Badge({ label, tone = 'neutral', icon, className }: BadgeProps) {
  const styles = toneStyles[tone];
  return (
    <View
      className={cn(
        'flex-row items-center gap-1 rounded-badge px-2.5 py-1',
        styles.container,
        className,
      )}
    >
      {icon}
      <Text className={cn('text-[12px] font-semibold', styles.label)}>{label}</Text>
    </View>
  );
}
