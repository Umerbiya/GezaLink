import type { LucideIcon } from 'lucide-react-native';
import { View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';

export interface TrustItem {
  icon: LucideIcon;
  label: string;
}

interface TrustStripProps {
  items: TrustItem[];
  className?: string;
}

/**
 * A compact row of trust pills ("Managed by GezaLink", "Professional advisors",
 * "Guided purchase", …). Reinforces the managed-marketplace promise positively
 * wherever a buyer is deciding — without implying they're left waiting on an
 * owner. Labels are passed in translated so the strip stays i18n-agnostic.
 */
export function TrustStrip({ items, className }: TrustStripProps) {
  const colors = useThemeColors();
  return (
    <View className={cn('flex-row flex-wrap gap-2', className)}>
      {items.map(({ icon: Icon, label }) => (
        <View
          key={label}
          className="flex-row items-center gap-1 rounded-pill bg-brand-tint px-2.5 py-1"
        >
          <Icon size={12} color={colors.brand.primary} strokeWidth={2} />
          <Caption className="text-[11px] font-semibold text-brand-dark">{label}</Caption>
        </View>
      ))}
    </View>
  );
}
