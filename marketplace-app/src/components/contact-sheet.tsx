import { ChevronRight, ShieldCheck, Timer, X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { IconComponent } from '@/types/icon';

export interface ContactSheetAction {
  key: string;
  icon: IconComponent;
  label: string;
  hint?: string;
  /** Icon colour — defaults to the brand primary. Use platform colours for WhatsApp/Telegram. */
  tone?: string;
  /** Optional tinted circle background behind the icon. Defaults to the brand tint. */
  toneBg?: string;
  loading?: boolean;
  onPress: () => void;
}

export interface ContactSheetProps {
  title: string;
  subtitle: string;
  actions: ContactSheetAction[];
  /** Show the "Advisors reply in under 5 min" + "Managed securely" reassurance footer. */
  showTrustFooter?: boolean;
  /** Optional fine-print rendered beneath the actions (e.g. the anti-bypass disclosure). */
  disclosure?: ReactNode;
  onClose: () => void;
}

/** A single Material-3 style contact channel row: tinted leading icon, label + hint, chevron. */
function ContactActionRow({ action }: { action: ContactSheetAction }) {
  const colors = useThemeColors();
  const tone = action.tone ?? colors.brand.primary;
  const Icon = action.icon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ busy: action.loading }}
      disabled={action.loading}
      onPress={action.onPress}
      className="flex-row items-center gap-4 rounded-2xl border border-card-border bg-card-bg px-4 py-3.5"
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      <View
        className="h-11 w-11 items-center justify-center rounded-full"
        style={{ backgroundColor: action.toneBg ?? colors.brand.tint }}
      >
        {action.loading ? (
          <ActivityIndicator size="small" color={tone} />
        ) : (
          <Icon size={21} color={tone} strokeWidth={2} />
        )}
      </View>
      <View className="flex-1">
        <Body className="font-semibold">{action.label}</Body>
        {action.hint ? <Caption className="mt-0.5 text-ink-secondary">{action.hint}</Caption> : null}
      </View>
      <ChevronRight size={20} color={colors.ink.muted} strokeWidth={2} />
    </Pressable>
  );
}

/**
 * Managed-marketplace contact sheet. Consolidates every communication channel
 * (call / WhatsApp / Telegram / schedule viewing) behind a single "Talk to GezaLink"
 * affordance so the sticky footer stays focused on the primary offer CTA. Reused for
 * both the GezaLink-managed and direct-lister cases via props.
 */
export function ContactSheet({
  title,
  subtitle,
  actions,
  showTrustFooter,
  disclosure,
  onClose,
}: ContactSheetProps) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <View
          className="max-h-[88%] rounded-t-card bg-neutral-bg"
          style={{ paddingBottom: Math.max(insets.bottom, 20) }}
        >
          <View className="items-center pt-3">
            <View className="h-1 w-10 rounded-full bg-card-border" />
          </View>

          <View className="flex-row items-start justify-between gap-3 px-5 pb-1 pt-3">
            <View className="flex-1 gap-1.5">
              <Heading level="h3">{title}</Heading>
              <Body className="leading-[21px] text-ink-secondary">{subtitle}</Body>
            </View>
            <IconButton
              accessibilityLabel={t('common.cancel')}
              onPress={onClose}
              icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
            />
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8, gap: 12 }}
          >
            {actions.map((action) => (
              <ContactActionRow key={action.key} action={action} />
            ))}

            {showTrustFooter ? (
              <View className="mt-2 gap-2.5 rounded-2xl bg-brand-tint px-4 py-3.5">
                <View className="flex-row items-center gap-2">
                  <Timer size={15} color={colors.brand.primary} strokeWidth={2} />
                  <Caption className="flex-1 text-ink-secondary">{t('listing.contactResponseTime')}</Caption>
                </View>
                <View className="flex-row items-center gap-2">
                  <ShieldCheck size={15} color={colors.brand.primary} strokeWidth={2} />
                  <Caption className="flex-1 font-medium text-brand-dark">{t('listing.managedSecurely')}</Caption>
                </View>
              </View>
            ) : null}

            {disclosure ? <View className="mt-1 px-1">{disclosure}</View> : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
