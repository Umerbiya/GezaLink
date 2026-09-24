import React from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { useThemeColors } from '@/providers/theme-provider';

const DOT = 8;
const ACTIVE_WIDTH = 22;

/** Pill-dot page indicator that tracks fractional scroll progress — the
 * active pill smoothly expands/contracts as you swipe, rather than snapping. */
export function OnboardingPagination({ count, progress }: { count: number; progress: SharedValue<number> }) {
  const colors = useThemeColors();
  return (
    <View style={styles.row}>
      {Array.from({ length: count }).map((_, i) => (
        <Dot key={i} index={i} progress={progress} color={colors.brand.primary} />
      ))}
    </View>
  );
}

function Dot({ index, progress, color }: { index: number; progress: SharedValue<number>; color: string }) {
  const style = useAnimatedStyle(() => {
    const proximity = Math.max(0, 1 - Math.abs(progress.value - index));
    return {
      width: interpolate(proximity, [0, 1], [DOT, ACTIVE_WIDTH], Extrapolation.CLAMP),
      opacity: interpolate(proximity, [0, 1], [0.35, 1], Extrapolation.CLAMP),
    };
  });
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  dot: { height: DOT, borderRadius: DOT / 2 },
});
