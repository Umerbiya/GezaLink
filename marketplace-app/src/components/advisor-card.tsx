import { Headset, Phone, ShieldCheck } from 'lucide-react-native';
import { Linking, Pressable, View } from 'react-native';

import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';

interface AdvisorCardProps {
  /** Assigned advisor's name; falls back to a generic label when not yet named. */
  name: string | null;
  /** The advisor's number; when present the card offers a one-tap call. */
  phone?: string | null;
  /** One-line description of what the advisor is doing right now. */
  subtitle: string;
  /** Show the "Managed by GezaLink" trust footer (default true). */
  showTrustFooter?: boolean;
  className?: string;
}

/**
 * The customer-facing "Your advisor" card. Turns the old passive "Waiting for a response"
 * void into an active, named human who represents the customer — the single biggest trust
 * lever in the managed marketplace. The advisor is the *requirement's* current advisor, so
 * the same person shows on the request, its offers and its viewings, and follows a
 * reassignment. Reused across all three so they never disagree.
 */
export function AdvisorCard({ name, phone, subtitle, showTrustFooter = true, className }: AdvisorCardProps) {
  const colors = useThemeColors();
  const displayName = name?.trim() || 'Your GezaLink advisor';
  const callLabel = name?.trim() ? `Call ${name.trim().split(/\s+/)[0]}` : 'Call your advisor';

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
      {phone ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={callLabel}
          onPress={() => void Linking.openURL(`tel:${phone}`).catch(() => {})}
          className="flex-row items-center justify-center gap-2 rounded-field bg-brand-primary py-2.5"
          style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
        >
          <Phone size={16} color={colors.white} strokeWidth={2} />
          <Caption className="font-semibold text-white">{callLabel}</Caption>
        </Pressable>
      ) : null}
      {showTrustFooter ? (
        <View className="flex-row items-center gap-1.5 border-t border-card-border pt-2.5">
          <ShieldCheck size={14} color={colors.brand.primary} strokeWidth={2} />
          <Caption className="text-ink-muted">Managed by GezaLink · Secure transaction</Caption>
        </View>
      ) : null}
    </View>
  );
}
