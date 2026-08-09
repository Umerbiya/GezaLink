import { type Href, usePathname, useRouter } from 'expo-router';
import { X } from 'lucide-react-native';
import React, { useEffect } from 'react';
import { Modal, Platform, Pressable, Text, View } from 'react-native';
import Animated, { SlideInLeft } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { isNavItemActive, visibleNavItems } from './nav-items';
import { NavRow } from './nav-row';

/**
 * Mobile off-canvas navigation. Slides in from the left over a dimmed backdrop,
 * mirroring the app's existing `Select` sheet pattern. Closes on backdrop tap,
 * Android back (`onRequestClose`), web Escape, and — via the parent — route
 * changes.
 */
export function NavDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const { broker } = useAuth();

  // Web: close on Escape.
  useEffect(() => {
    if (Platform.OS !== 'web' || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const items = visibleNavItems(broker);

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable className="flex-1 flex-row bg-black/40" onPress={onClose} accessibilityLabel="Close navigation">
        <Animated.View
          entering={SlideInLeft.duration(220)}
          role="navigation"
          accessibilityLabel="Primary"
          style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }}
          className="h-full w-[82%] max-w-[320px] border-r border-card-border bg-card-bg"
        >
          {/* Stop backdrop taps inside the panel from closing the drawer. */}
          <Pressable className="flex-1" onPress={() => {}}>
            <View className="mb-4 flex-row items-center justify-between px-4">
              <View className="flex-row items-center gap-2">
                <View className="h-7 w-7 items-center justify-center rounded-lg bg-nav-accent">
                  <Text className="text-[14px] font-black text-white">G</Text>
                </View>
                <Text className="text-[16px] font-bold text-ink">GezaLink</Text>
              </View>
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close navigation"
                className="h-9 w-9 items-center justify-center rounded-full active:bg-neutral-bg"
              >
                <X size={20} color={colors.ink.secondary} strokeWidth={2} />
              </Pressable>
            </View>

            <View className="gap-1 px-3">
              {items.map((item) => (
                <NavRow
                  key={item.key}
                  item={item}
                  active={isNavItemActive(pathname, item.href)}
                  onPress={() => {
                    onClose();
                    router.navigate(item.href as Href);
                  }}
                />
              ))}
            </View>
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}
