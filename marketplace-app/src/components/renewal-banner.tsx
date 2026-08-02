import { AlertTriangle } from 'lucide-react-native';
import { View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import type { RenewalState } from '@/lib/renewal';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

/** 30/60-day renewal warning/danger banner — shown wherever an owner reviews a listing. */
export function RenewalBanner({ state, className }: { state: RenewalState; className?: string }) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const danger = state.level === 'danger';
  if (!state.titleKey || !state.messageKey) return null;
  return (
    <View
      className={cn(
        'flex-row items-start gap-2 px-3 py-2.5',
        danger ? 'bg-danger-bg' : 'bg-gold-bg',
        className,
      )}
    >
      <AlertTriangle
        size={15}
        color={danger ? colors.danger : colors.gold}
        strokeWidth={2.2}
        style={{ marginTop: 1 }}
      />
      <View className="flex-1">
        <Caption className={cn('font-semibold', danger ? 'text-danger' : 'text-gold')}>
          {t(state.titleKey)}
        </Caption>
        <Caption className={cn('mt-0.5 leading-[16px]', danger ? 'text-danger' : 'text-gold')}>
          {t(state.messageKey, state.messageParams)}
        </Caption>
      </View>
    </View>
  );
}
