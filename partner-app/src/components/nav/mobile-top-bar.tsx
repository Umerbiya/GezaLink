import { Menu } from 'lucide-react-native';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useThemeColors } from '@/providers/theme-provider';

/**
 * Slim top header for phones (< md). Owns the top safe-area inset — the primary
 * screens below it no longer add their own — and exposes the hamburger that
 * opens the off-canvas {@link NavDrawer}.
 */
export function MobileTopBar({ onMenu }: { onMenu: () => void }) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();

  return (
    <View
      style={{ paddingTop: insets.top + 6 }}
      className="flex-row items-center gap-2 border-b border-card-border bg-card-bg px-3 pb-3"
    >
      <Pressable
        onPress={onMenu}
        accessibilityRole="button"
        accessibilityLabel="Open navigation"
        className="h-9 w-9 items-center justify-center rounded-full active:bg-neutral-bg"
      >
        <Menu size={22} color={colors.ink.DEFAULT} strokeWidth={2} />
      </Pressable>
      <View className="flex-row items-center gap-2">
        <View className="h-6 w-6 items-center justify-center rounded-lg bg-nav-accent">
          <Text className="text-[13px] font-black text-white">G</Text>
        </View>
        <Text className="text-[15px] font-bold text-ink">GezaLink</Text>
      </View>
    </View>
  );
}
