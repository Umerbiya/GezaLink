import { CircleCheck, Image as ImageIcon, MapPin } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';
import Svg, { Defs, Ellipse, LinearGradient, Rect, Stop } from 'react-native-svg';

import { CardIcon, CardLabel, FloatingCard } from '@/components/onboarding/FloatingCard';
import { useEntrance } from '@/components/onboarding/use-entrance';
import { useIdleFloat } from '@/components/onboarding/use-idle-float';
import { usePulse } from '@/components/onboarding/use-pulse';
import { useT } from '@/providers/i18n-provider';
import { useThemeColors } from '@/providers/theme-provider';

const VIEWBOX = 220;

/** PROPERTY — a stylized modern building with a listing card, photo
 * thumbnails, an "Available" badge, and a location pin. Page 1 of onboarding:
 * "Put Your Properties to Work". */
export function AnimatedPropertyScene({ active, size }: { active: boolean; size: number }) {
  const colors = useThemeColors();
  const t = useT();
  const reduceMotion = useReducedMotion();
  const idle = active && !reduceMotion;

  const building = useEntrance(active, { delay: 0, translateY: 26, scale: 0.92 });
  const listingCard = useEntrance(active, { delay: 260, translateY: 16 });
  const thumbnails = useEntrance(active, { delay: 400, translateY: 10, scale: 0.7 });
  const availableBadge = useEntrance(active, {
    delay: 560,
    translateY: 8,
    scale: 0.5,
    spring: { damping: 11, stiffness: 180 },
  });
  const pin = useEntrance(active, {
    delay: 680,
    translateY: -42,
    scale: 0.6,
    spring: { damping: 9, stiffness: 170, mass: 0.7 },
  });

  const buildingFloat = useIdleFloat(idle, { amplitude: 4, duration: 3200 });
  const listingFloat = useIdleFloat(idle, { amplitude: 5, duration: 2600, delay: 200 });
  const badgeFloat = useIdleFloat(idle, { amplitude: 4, duration: 2400, delay: 500 });
  const pinPulse = usePulse(idle, { maxScale: 2.1, duration: 1800 });

  // Deterministic "lit window" pattern so it reads as alive, not random noise.
  const towerWindows = Array.from({ length: 12 }, (_, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    return { x: 92 + col * 20, y: 64 + row * 24, lit: i === 2 || i === 7 };
  });
  const wingWindows = Array.from({ length: 6 }, (_, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    return { x: 34 + col * 22, y: 112 + row * 22, lit: i === 3 };
  });

  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={[StyleSheet.absoluteFill, building, buildingFloat]}>
        <Svg width={size} height={size} viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}>
          <Defs>
            <LinearGradient id="wallMain" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.card.bg} />
              <Stop offset="1" stopColor={colors.brand.tint} />
            </LinearGradient>
            <LinearGradient id="wallSide" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.brand.light} />
              <Stop offset="1" stopColor={colors.brand.tint} />
            </LinearGradient>
          </Defs>

          <Ellipse cx={110} cy={190} rx={72} ry={9} fill={colors.ink.DEFAULT} opacity={0.08} />

          {/* Side wing (shadow side, reads as depth behind the tower). */}
          <Rect x={26} y={104} width={48} height={82} rx={8} fill="url(#wallSide)" stroke={colors.card.border} strokeWidth={1} />
          <Rect x={26} y={100} width={48} height={5} rx={2.5} fill={colors.brand.dark} />

          {/* Main tower. */}
          <Rect x={78} y={50} width={90} height={136} rx={10} fill="url(#wallMain)" stroke={colors.card.border} strokeWidth={1} />
          <Rect x={78} y={46} width={90} height={7} rx={3.5} fill={colors.brand.primary} />

          {/* Entrance. */}
          <Rect x={112} y={152} width={24} height={34} rx={3} fill={colors.brand.light} stroke={colors.brand.primary} strokeWidth={1.25} />

          {towerWindows.map((w, i) => (
            <Rect
              key={`tw-${i}`}
              x={w.x}
              y={w.y}
              width={14}
              height={16}
              rx={2}
              fill={w.lit ? colors.brand.primary : colors.ink.DEFAULT}
              opacity={w.lit ? 0.55 : 0.08}
            />
          ))}
          {wingWindows.map((w, i) => (
            <Rect
              key={`ww-${i}`}
              x={w.x}
              y={w.y}
              width={12}
              height={14}
              rx={2}
              fill={w.lit ? colors.brand.primary : colors.ink.DEFAULT}
              opacity={w.lit ? 0.55 : 0.08}
            />
          ))}
        </Svg>
      </Animated.View>

      {/* Location pin + map ping, anchored at the building's base. */}
      <Animated.View style={[styles.pinWrap, { top: '68%', left: '46%' }, pin]}>
        <Animated.View style={[styles.pinRing, { borderColor: colors.brand.primary }, pinPulse]} />
        <MapPin size={26} color={colors.brand.primary} fill={colors.brand.tint} strokeWidth={1.75} />
      </Animated.View>

      {/* Listing chip. */}
      <FloatingCard position={{ top: '6%', left: '4%' }} animatedStyle={[listingCard, listingFloat]}>
        <CardIcon tint={colors.brand.tint}>
          <ImageIcon size={14} color={colors.brand.primary} strokeWidth={2} />
        </CardIcon>
        <CardLabel color={colors.brand.dark}>{t('onboarding.badge.forRent')}</CardLabel>
      </FloatingCard>

      {/* Photo thumbnail stack. */}
      <Animated.View style={[styles.thumbStack, { top: '8%', right: '8%' }, thumbnails]}>
        <View style={[styles.thumb, { backgroundColor: colors.brand.light, borderColor: colors.card.bg }]} />
        <View style={[styles.thumb, styles.thumbOverlap, { backgroundColor: colors.brand.primary, borderColor: colors.card.bg }]} />
      </Animated.View>

      {/* Available badge. */}
      <FloatingCard
        position={{ bottom: '18%', right: '6%' }}
        animatedStyle={[availableBadge, badgeFloat]}
        compact
      >
        <CircleCheck size={14} color={colors.success} strokeWidth={2.25} />
        <CardLabel color={colors.success} size={10.5}>
          {t('onboarding.badge.available')}
        </CardLabel>
      </FloatingCard>
    </View>
  );
}

const styles = StyleSheet.create({
  pinWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -13,
    marginTop: -26,
  },
  pinRing: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
  },
  thumbStack: {
    position: 'absolute',
    flexDirection: 'row',
  },
  thumb: {
    width: 30,
    height: 30,
    borderRadius: 10,
    borderWidth: 2,
  },
  thumbOverlap: {
    marginLeft: -12,
  },
});
