import { Headset, ShieldCheck } from 'lucide-react-native';
import { View } from 'react-native';

import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';

interface AdvisorCardProps {
  /** Assigned advisor's name; falls back to a generic label when not yet named. */
  name: string | null;
  /** One-line description of what the advisor is doing right now. */
  subtitle: string;
  /** Show the "Managed by GezaLink" trust footer (default true). */
  showTrustFooter?: boolean;
  className?: string;
}

/**
 * The buyer-facing "Your advisor" card for managed (high-value) listings. Turns
 * the old passive "Waiting for a response" void into an active, named human who
 * represents the buyer — the single biggest trust lever in the managed
 * marketplace. Reused across the offer thread, the offers list, and the
 * post-acceptance viewing flow so the same person shows up end-to-end.
 */
export function AdvisorCard({ name, subtitle, showTrustFooter = true, className }: AdvisorCardProps) {
  const colors = useThemeColors();
  const displayName = name?.trim() || 'Your GezaLink advisor';

  return (
    <View className={cn('gap-3 rounded-card border border-brand-primary bg-brand-tint p-4', className)}>
      <View className="flex-row items-center gap-3">
        <View className="h-11 w-11 items-center justify-center rounded-full bg-brand-primary">
          <Headset size={20} color={colors.white} strokeWidth={2} />
        </View>
        <View className="flex-1">
          <Caption className="uppercase tracking-widest text-brand-primary">Your advisor</Caption>
          <Body className="font-semibold text-brand-dark" numberOfLines={1}>
            {displayName}
          </Body>
        </View>
      </View>
      <Body className="text-[14px] text-ink-secondary">{subtitle}</Body>
      {showTrustFooter ? (
        <View className="flex-row items-center gap-1.5 border-t border-card-border pt-2.5">
          <ShieldCheck size={14} color={colors.brand.primary} strokeWidth={2} />
          <Caption className="text-ink-muted">Managed by GezaLink · Secure transaction</Caption>
        </View>
      ) : null}
    </View>
  );
}
