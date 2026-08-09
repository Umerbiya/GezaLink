import React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { cn } from '@/lib/cn';
import { useThemeColors } from '@/providers/theme-provider';
import type { NavItem } from './nav-items';

/** Web-only ARIA that RN ignores on native — spread onto the row Pressable. */
function webCurrent(active: boolean) {
  if (Platform.OS !== 'web') return {};
  return { 'aria-current': active ? ('page' as const) : undefined };
}

/**
 * One navigation entry, shared by the desktop sidebar and mobile drawer so
 * active/hover behaviour stays identical. The label is always rendered at its
 * natural width; the collapsing sidebar clips it via `overflow-hidden` as its
 * width animates, giving a smooth icon→label reveal without an abrupt toggle.
 */
export function NavRow({
  item,
  active,
  onPress,
}: {
  item: NavItem;
  active: boolean;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  const { Icon } = item;
  const iconColor = active ? colors.nav.accent : colors.ink.secondary;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={item.label}
      accessibilityState={{ selected: active }}
      {...webCurrent(active)}
      className={cn(
        'relative flex-row items-center gap-3 rounded-field px-3 py-2.5',
        active ? 'bg-nav-tint' : 'active:bg-neutral-bg hover:bg-neutral-bg',
      )}
    >
      {active ? <View className="absolute bottom-2 left-0 top-2 w-1 rounded-r-full bg-nav-accent" /> : null}
      <Icon size={22} color={iconColor} strokeWidth={active ? 2.4 : 2} />
      <Text
        numberOfLines={1}
        className={cn('text-[15px]', active ? 'font-semibold text-nav-accent' : 'font-medium text-ink-secondary')}
      >
        {item.label}
      </Text>
    </Pressable>
  );
}
