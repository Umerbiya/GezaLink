import { ArrowLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { IconButton } from '@/components/ui/icon-button';
import { Heading } from '@/components/ui/typography';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export interface ListScreenHeaderProps {
  title: string;
  onBack: () => void;
  /** Optional icon buttons rendered on the trailing edge (e.g. inbox, add). */
  rightActions?: ReactNode;
}

/**
 * Shared title bar for top-level list screens (My Listings, Appointments).
 * Deliberately has no bottom border of its own — the parent wraps this together
 * with a `FilterTabBar` inside one `bg-card-bg` panel so the divider sits below
 * the tabs, not between the title and the tabs.
 */
export function ListScreenHeader({ title, onBack, rightActions }: ListScreenHeaderProps) {
  const colors = useThemeColors();
  const { t } = useTranslation();

  return (
    <View className="flex-row items-center justify-between px-4 pb-3 pt-2">
      <View className="flex-row items-center gap-2">
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={onBack}
          className="bg-neutral-bg"
          icon={<ArrowLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h2">{title}</Heading>
      </View>
      {rightActions ? <View className="flex-row items-center gap-2">{rightActions}</View> : null}
    </View>
  );
}
