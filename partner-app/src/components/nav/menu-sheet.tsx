import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Bell, CalendarDays, ChevronRight, LogOut } from 'lucide-react-native';
import type { ComponentType } from 'react';
import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { tierLabel } from '@/lib/labels';
import { useAuth } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { publicUrl } from '@/services/storage';

const SPRING = { damping: 20, stiffness: 220, mass: 0.9 } as const;
const CLOSE_DISTANCE = 120;
const CLOSE_VELOCITY = 900;
const BACKDROP_MAX = 0.5;

type MenuIcon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
interface MenuItem {
  key: string;
  label: string;
  Icon: MenuIcon;
  onPress: () => void;
  visible: boolean;
}

/**
 * App-wide animated menu sheet. Slides up on a spring, dims a tap-to-dismiss
 * backdrop, and can be flung/swiped down to close. Headed by the signed-in
 * user's identity; holds the secondary destinations that aren't bottom tabs.
 * Always mounted (off-screen + non-interactive when closed) so open/close play
 * without remounting.
 */
export function MenuSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const router = useRouter();
  const { broker, signOut } = useAuth();
  const { t } = useI18n();

  const translateY = useSharedValue(height);

  useEffect(() => {
    translateY.value = visible ? withSpring(0, SPRING) : withTiming(height, { duration: 220 });
  }, [visible, height, translateY]);

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: translateY.value }] }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateY.value, [0, height], [BACKDROP_MAX, 0], Extrapolation.CLAMP),
  }));

  const pan = Gesture.Pan()
    .activeOffsetY(12) // only take over on a real downward drag, never on taps
    .onUpdate((e) => {
      // eslint-disable-next-line react-hooks/immutability -- reanimated shared value
      translateY.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY > CLOSE_DISTANCE || e.velocityY > CLOSE_VELOCITY) {
        runOnJS(onClose)();
      } else {
        // eslint-disable-next-line react-hooks/immutability -- reanimated shared value
        translateY.value = withSpring(0, SPRING);
      }
    });

  const go = (path: string) => {
    onClose();
    // Small route pushes are fine here; sheet closes first.
    router.push(path as never);
  };

  const isSubcityAdmin = broker?.role === 'subcity_admin';
  const roleLabel = isSubcityAdmin ? t('role.subcityAdmin') : tierLabel(broker?.tier);
  const initials = (broker?.full_name ?? 'B')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
  const avatarUrl = publicUrl(broker?.avatar_url);

  const items: MenuItem[] = [
    { key: 'notifications', label: 'Notifications', Icon: Bell, onPress: () => go('/notifications'), visible: true },
    {
      key: 'schedule',
      label: 'Schedule',
      Icon: CalendarDays,
      onPress: () => go('/(tabs)/schedule'),
      // SubCity admins have Schedule as a tab already; premium brokers reach it here.
      visible: broker?.tier === 'premium',
    },
  ];

  return (
    <View
      pointerEvents={visible ? 'auto' : 'none'}
      style={[StyleSheet.absoluteFill, { zIndex: 100 }]}
    >
      {/* Dim backdrop — tap to dismiss */}
      <Animated.View style={[StyleSheet.absoluteFill, backdropStyle, { backgroundColor: '#000' }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
      </Animated.View>

      {/* Sheet */}
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[sheetStyle, { position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: insets.bottom + 12 }]}
          className="rounded-t-card border-t border-card-border bg-card-bg pt-2.5"
        >
          {/* Grab handle */}
          <View className="items-center pb-3">
            <View className="h-1.5 w-11 rounded-full bg-card-border" />
          </View>

          {/* Identity header */}
          <View className="mx-4 mb-2 flex-row items-center gap-3 border-b border-card-border pb-4">
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={{ width: 48, height: 48, borderRadius: 24 }} contentFit="cover" />
            ) : (
              <View className="h-12 w-12 items-center justify-center rounded-full bg-nav-accent">
                <Text className="text-[17px] font-bold text-white">{initials}</Text>
              </View>
            )}
            <View className="flex-1 gap-1">
              <Text className="text-[16px] font-bold text-ink" numberOfLines={1}>
                {broker?.full_name ?? 'Broker'}
              </Text>
              <View className="flex-row">
                <Badge label={roleLabel} tone="brand" />
              </View>
            </View>
          </View>

          {/* Items */}
          <View className="gap-1 px-3 pt-1">
            {items
              .filter((it) => it.visible)
              .map(({ key, label, Icon, onPress }) => (
                <Pressable
                  key={key}
                  onPress={onPress}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  className="min-h-[52px] flex-row items-center gap-3 rounded-field px-3 active:bg-neutral-bg"
                >
                  <Icon size={22} color={colors.ink.secondary} strokeWidth={2} />
                  <Text className="flex-1 text-[15px] font-medium text-ink">{label}</Text>
                  <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />
                </Pressable>
              ))}

            {/* Sign out */}
            <View className="my-1 h-px bg-card-border" />
            <Pressable
              onPress={() => {
                onClose();
                void signOut();
              }}
              accessibilityRole="button"
              accessibilityLabel="Sign out"
              className={cn('min-h-[52px] flex-row items-center gap-3 rounded-field px-3 active:bg-danger-bg')}
            >
              <LogOut size={22} color={colors.danger} strokeWidth={2} />
              <Text className="flex-1 text-[15px] font-semibold text-danger">Sign out</Text>
            </Pressable>
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}
