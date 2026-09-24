import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { useThemeColors } from '@/providers/theme-provider';

const PRESS_IN = { damping: 16, stiffness: 320 };
const PRESS_OUT = { damping: 12, stiffness: 220 };

/** Primary onboarding CTA (Next / Get Started) — filled coral pill with a
 * calm press-scale micro-interaction (~0.97, spring back). */
export function OnboardingPrimaryButton({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useThemeColors();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPressIn={() => {
          // eslint-disable-next-line react-hooks/immutability -- reanimated shared value
          scale.value = withSpring(0.97, PRESS_IN);
        }}
        onPressOut={() => {
          // eslint-disable-next-line react-hooks/immutability -- reanimated shared value
          scale.value = withSpring(1, PRESS_OUT);
        }}
        onPress={onPress}
        style={[styles.primary, { backgroundColor: colors.brand.primary }]}
      >
        <Text style={styles.primaryLabel}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

/** Ghost "Skip" button — top-corner, quiet, same press-scale language. */
export function OnboardingSkipButton({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useThemeColors();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }], opacity: scale.value }));

  return (
    <Animated.View style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        onPressIn={() => {
          // eslint-disable-next-line react-hooks/immutability -- reanimated shared value
          scale.value = withSpring(0.94, PRESS_IN);
        }}
        onPressOut={() => {
          // eslint-disable-next-line react-hooks/immutability -- reanimated shared value
          scale.value = withSpring(1, PRESS_OUT);
        }}
        onPress={onPress}
        style={styles.skip}
      >
        <Text style={[styles.skipLabel, { color: colors.ink.secondary }]}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  primary: {
    height: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryLabel: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  skip: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  skipLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
});
