import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useThemeColors } from '@/providers/theme-provider';

interface FloatingCardProps {
  /** Absolute position within the parent stage, e.g. `{ top: '8%', left: '6%' }`. */
  position: ViewStyle;
  /** Entrance/idle animated style (opacity, translate, scale) to compose on top of `position`. */
  animatedStyle?: StyleProp<any>;
  children: React.ReactNode;
  /** Tighter padding for small chips/badges vs. a full info card. */
  compact?: boolean;
}

/**
 * A small "floating UI" layer used across all three onboarding scenes —
 * listing cards, offer notifications, deal confirmations, badges. Keeps the
 * elevated-card look (rounded, bordered, soft shadow) consistent everywhere.
 */
export function FloatingCard({ position, animatedStyle, children, compact }: FloatingCardProps) {
  const colors = useThemeColors();
  return (
    <Animated.View
      style={[
        styles.base,
        compact ? styles.compact : styles.roomy,
        {
          backgroundColor: colors.card.bg,
          borderColor: colors.card.border,
          shadowColor: colors.ink.DEFAULT,
        },
        position,
        animatedStyle,
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** Small icon-in-tinted-circle used inside floating cards. */
export function CardIcon({
  children,
  tint,
}: {
  children: React.ReactNode;
  tint: string;
}) {
  return <View style={[styles.iconWrap, { backgroundColor: tint }]}>{children}</View>;
}

export function CardLabel({ children, color, size = 11 }: { children: React.ReactNode; color: string; size?: number }) {
  return (
    <Text numberOfLines={1} style={{ fontSize: size, fontWeight: '700', color }}>
      {children}
    </Text>
  );
}

export function CardSubLabel({ children, color }: { children: React.ReactNode; color: string }) {
  return (
    <Text numberOfLines={1} style={{ fontSize: 9.5, fontWeight: '500', color }}>
      {children}
    </Text>
  );
}

/** A small round icon "node" — used for the customer/property/offer avatars
 * that the connector lines in the Offer and Deal scenes link together. */
export function NodeChip({
  position,
  animatedStyle,
  borderColor,
  size = 34,
  children,
}: {
  position: ViewStyle;
  animatedStyle?: StyleProp<any>;
  borderColor: string;
  size?: number;
  children: React.ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <Animated.View
      style={[
        styles.node,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderColor,
          backgroundColor: colors.card.bg,
          shadowColor: colors.ink.DEFAULT,
        },
        position,
        animatedStyle,
      ]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  roomy: {
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  compact: {
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 999,
  },
  iconWrap: {
    width: 26,
    height: 26,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  node: {
    position: 'absolute',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
});
