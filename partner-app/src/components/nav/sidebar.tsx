import AsyncStorage from '@react-native-async-storage/async-storage';
import { type Href, usePathname, useRouter } from 'expo-router';
import { PanelLeft, PanelLeftClose } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useDerivedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { storageKeys } from '@/config/app-config';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { isNavItemActive, visibleNavItems } from './nav-items';
import { NavRow } from './nav-row';

const EXPANDED = 248;
const COLLAPSED = 76;
const DURATION = 240;

/** Persistent left rail shown at ≥ md widths; replaces the old bottom tab bar. */
export function Sidebar() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const { broker } = useAuth();

  const [collapsed, setCollapsed] = useState(false);

  // Restore the persisted collapse preference once (matches ThemeProvider's
  // async-read pattern).
  useEffect(() => {
    void AsyncStorage.getItem(storageKeys.navCollapsed).then((v) => {
      if (v === 'true') setCollapsed(true);
    });
  }, []);

  // Width is derived from `collapsed` so reanimated owns the transition — no
  // manual shared-value mutation.
  const width = useDerivedValue(
    () => withTiming(collapsed ? COLLAPSED : EXPANDED, { duration: DURATION, easing: Easing.out(Easing.cubic) }),
    [collapsed],
  );
  const containerStyle = useAnimatedStyle(() => ({ width: width.value }));

  const toggle = () => {
    setCollapsed((c) => !c);
    void AsyncStorage.setItem(storageKeys.navCollapsed, String(!collapsed));
  };

  const items = visibleNavItems(broker);

  return (
    <Animated.View
      role="navigation"
      accessibilityLabel="Primary"
      style={[containerStyle, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}
      className="h-full overflow-hidden border-r border-card-border bg-card-bg"
    >
      {/* Brand + collapse toggle */}
      <View className="mb-4 flex-row items-center justify-between px-3">
        {collapsed ? null : (
          <View className="flex-row items-center gap-2 pl-1">
            <View className="h-6 w-6 items-center justify-center rounded-lg bg-nav-accent">
              <Text className="text-[13px] font-black text-white">G</Text>
            </View>
            <Text className="text-[15px] font-bold text-ink" numberOfLines={1}>
              GezaLink
            </Text>
          </View>
        )}
        <Pressable
          onPress={toggle}
          accessibilityRole="button"
          accessibilityLabel={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="h-9 w-9 items-center justify-center rounded-full active:bg-neutral-bg hover:bg-neutral-bg"
        >
          {collapsed ? (
            <PanelLeft size={20} color={colors.ink.secondary} strokeWidth={2} />
          ) : (
            <PanelLeftClose size={20} color={colors.ink.secondary} strokeWidth={2} />
          )}
        </Pressable>
      </View>

      {/* Items */}
      <View className="gap-1 px-2">
        {items.map((item) => (
          <NavRow
            key={item.key}
            item={item}
            active={isNavItemActive(pathname, item.href)}
            onPress={() => router.navigate(item.href as Href)}
          />
        ))}
      </View>
    </Animated.View>
  );
}
