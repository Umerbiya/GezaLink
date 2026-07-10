import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useThemeColors } from '@/providers/theme-provider';
import { Heading } from './typography';

/** Simple back header for pushed (non-tab) screens. */
export function Header({ title, right }: { title: string; right?: React.ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  return (
    <View
      style={{ paddingTop: insets.top + 6 }}
      className="flex-row items-center gap-2 border-b border-card-border bg-card-bg px-3 pb-3"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={() => router.back()}
        className="h-9 w-9 items-center justify-center rounded-full active:opacity-70"
      >
        <ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />
      </Pressable>
      <Heading level="h3" className="flex-1" numberOfLines={1}>
        {title}
      </Heading>
      {right}
    </View>
  );
}
