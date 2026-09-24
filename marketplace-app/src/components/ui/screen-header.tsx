import { ArrowLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { IconButton } from '@/components/ui/icon-button';
import { Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export interface ScreenHeaderProps {
  /** Page title — rendered at a single, fixed type scale (`Heading` h2). */
  title: string;
  onBack: () => void;
  /** Optional supporting line under the title (`Caption` scale). */
  subtitle?: string;
  /** Icon buttons / text actions pinned to the trailing edge. */
  rightActions?: ReactNode;
  /**
   * Draw the hairline divider under the header. Leave `true` for standalone
   * screens; pass `false` when a `FilterTabBar` is docked directly beneath so
   * the divider sits below the tabs instead (see `ListScreenHeader`).
   */
  bordered?: boolean;
  className?: string;
}

/**
 * The single navigation header for every non-tab screen. Standardizes the back
 * button (icon, size, hit area, tinted circular pad), the title type scale, the
 * subtitle scale, and the surrounding padding so every page's top edge matches.
 */
export function ScreenHeader({
  title,
  onBack,
  subtitle,
  rightActions,
  bordered = true,
  className,
}: ScreenHeaderProps) {
  const colors = useThemeColors();
  const { t } = useTranslation();

  return (
    <View
      className={cn(
        'flex-row items-center justify-between gap-2 bg-card-bg px-4 pb-3 pt-2',
        bordered && 'border-b border-card-border',
        className,
      )}
    >
      <View className="flex-1 flex-row items-center gap-2">
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={onBack}
          className="bg-neutral-bg"
          icon={<ArrowLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <View className="flex-1">
          <Heading level="h2" numberOfLines={1}>
            {title}
          </Heading>
          {subtitle ? (
            <Caption className="mt-0.5" numberOfLines={1}>
              {subtitle}
            </Caption>
          ) : null}
        </View>
      </View>
      {rightActions ? <View className="flex-row items-center gap-2">{rightActions}</View> : null}
    </View>
  );
}
