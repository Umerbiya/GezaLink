import { AlertTriangle } from 'lucide-react-native';
import { View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import type { RenewalState } from '@/lib/renewal';
import { useThemeColors } from '@/providers/theme-provider';

/** 30/60-day renewal warning/danger banner — shown wherever a broker reviews a listing. */
export function RenewalBanner({ state, className }: { state: RenewalState; className?: string }) {
  const colors = useThemeColors();
  const danger = state.level === 'danger';
  if (!state.title || !state.message) return null;
  return (
    <View
      className={cn(
        'flex-row items-start gap-2 rounded-field px-3 py-2.5',
        danger ? 'bg-danger-bg' : 'bg-warning-bg',
        className,
      )}
    >
      <AlertTriangle
        size={15}
        color={danger ? colors.danger : colors.warning}
        strokeWidth={2.2}
        style={{ marginTop: 1 }}
      />
      <View className="flex-1">
        <Caption className={cn('font-semibold', danger ? 'text-danger' : 'text-warning')}>{state.title}</Caption>
        <Caption className={cn('mt-0.5 leading-[16px]', danger ? 'text-danger' : 'text-warning')}>
          {state.message}
        </Caption>
      </View>
    </View>
  );
}
