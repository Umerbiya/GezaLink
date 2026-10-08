import { Building2, CircleCheck, Smartphone, TrendingUp } from 'lucide-react-native';
import React, { useEffect } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { DrawnPath } from '@/components/onboarding/DrawnPath';
import { CardLabel, FloatingCard, NodeChip } from '@/components/onboarding/FloatingCard';
import { useEntrance } from '@/components/onboarding/use-entrance';
import { useIdleFloat } from '@/components/onboarding/use-idle-float';
import { usePulse } from '@/components/onboarding/use-pulse';
import { useT } from '@/providers/i18n-provider';
import { useThemeColors } from '@/providers/theme-provider';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const VIEWBOX = 220;
const GROWTH_D = 'M40,168 L70,176 L100,140 L130,150 L160,118 L185,100';
const GROWTH_AREA_D = `${GROWTH_D} L185,190 L40,190 Z`;
const GROWTH_LENGTH = 200;

const NETWORK_NODES: { position: ViewStyle; size: number; delay: number }[] = [
  { position: { top: '3%', left: '40%' }, size: 6, delay: 1300 },
  { position: { top: '13%', right: '15%' }, size: 5, delay: 1380 },
  { position: { top: '48%', left: '1%' }, size: 7, delay: 1460 },
  { position: { top: '58%', right: '2%' }, size: 5, delay: 1540 },
  { position: { top: '87%', left: '22%' }, size: 6, delay: 1620 },
  { position: { top: '90%', right: '20%' }, size: 5, delay: 1700 },
];

function NetworkNode({
  active,
  position,
  size,
  delay,
  color,
}: {
  active: boolean;
  position: ViewStyle;
  size: number;
  delay: number;
  color: string;
}) {
  const entrance = useEntrance(active, { delay, translateY: 0, scale: 0.2, spring: { damping: 12, stiffness: 140 } });
  return (
    <Animated.View
      style={[
        { position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: color },
        position,
        entrance,
      ]}
    />
  );
}

/** DEALS — the full broker workflow converging: property + offer connect into
 * a confirmed deal, with a growth line and network nodes as the payoff. This
 * is the strongest, most composed page in the sequence. Page 3: "Grow Your
 * Property Business". */
export function AnimatedDealScene({ active, size }: { active: boolean; size: number }) {
  const colors = useThemeColors();
  const t = useT();
  const reduceMotion = useReducedMotion();
  const idle = active && !reduceMotion;

  const propertyChip = useEntrance(active, { delay: 0, translateY: 6, scale: 0.7 });
  const leadChip = useEntrance(active, { delay: 150, translateY: 6, scale: 0.7 });
  const dealCard = useEntrance(active, {
    delay: 750,
    translateY: 10,
    scale: 0.55,
    spring: { damping: 11, stiffness: 190 },
  });
  const growthChip = useEntrance(active, { delay: 1550, translateY: 10, scale: 0.7 });

  const dealFloat = useIdleFloat(idle, { amplitude: 3, duration: 2800 });
  const dealGlow = usePulse(idle, { minScale: 1, maxScale: 1.3, duration: 2200 });

  const connectPct = useSharedValue(0);
  const growthPct = useSharedValue(0);
  const areaOpacity = useSharedValue(0);

  useEffect(() => {
    if (active) {
      if (reduceMotion) {
        connectPct.value = 1;
        growthPct.value = 1;
        areaOpacity.value = 0.9;
        return;
      }
      connectPct.value = 0;
      growthPct.value = 0;
      areaOpacity.value = 0;
      connectPct.value = withDelay(420, withTiming(1, { duration: 500 }));
      growthPct.value = withDelay(1150, withTiming(1, { duration: 650 }));
      areaOpacity.value = withDelay(1350, withTiming(0.9, { duration: 500 }));
    } else {
      connectPct.value = 0;
      growthPct.value = 0;
      areaOpacity.value = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, reduceMotion]);

  const areaAnimatedProps = useAnimatedProps(() => ({ opacity: areaOpacity.value }));

  const dealW = 138;
  const dealH = 56;

  return (
    <View style={{ width: size, height: size }}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width={size} height={size} viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}>
          <Defs>
            <LinearGradient id="growthFill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.brand.primary} stopOpacity={0.32} />
              <Stop offset="1" stopColor={colors.brand.primary} stopOpacity={0} />
            </LinearGradient>
          </Defs>

          {/* Property + offer converging into the deal. */}
          <DrawnPath d="M34,66 Q60,100 96,124" color={colors.brand.primary} progress={connectPct} />
          <DrawnPath d="M186,66 Q160,100 124,124" color={colors.brand.primary} progress={connectPct} />

          {/* Growth line + soft area fill beneath it. */}
          <AnimatedPath d={GROWTH_AREA_D} fill="url(#growthFill)" stroke="none" animatedProps={areaAnimatedProps} />
          <DrawnPath d={GROWTH_D} color={colors.brand.primary} progress={growthPct} strokeWidth={2.5} opacity={0.9} length={GROWTH_LENGTH} />
        </Svg>
      </View>

      {/* Network — the broker's growing reach. */}
      {NETWORK_NODES.map((n, i) => (
        <NetworkNode key={i} active={active} position={n.position} size={n.size} delay={n.delay} color={colors.brand.primary} />
      ))}

      {/* Property node. */}
      <NodeChip position={{ top: '24%', left: '6%' }} animatedStyle={propertyChip} borderColor={colors.brand.primary}>
        <Building2 size={16} color={colors.brand.primary} strokeWidth={2} />
      </NodeChip>

      {/* Offer node. */}
      <NodeChip position={{ top: '24%', right: '6%' }} animatedStyle={leadChip} borderColor={colors.brand.primary}>
        <Smartphone size={16} color={colors.brand.primary} strokeWidth={2} />
      </NodeChip>

      {/* Deal confirmation — the hero element, with a soft coral glow behind it. */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.glow,
          {
            left: '50%',
            top: '44%',
            width: dealW * 1.35,
            height: dealH * 1.7,
            marginLeft: (-dealW * 1.35) / 2,
            marginTop: (-dealH * 1.7) / 2,
            backgroundColor: colors.brand.tint,
          },
          dealGlow,
        ]}
      />
      <Animated.View
        style={[
          styles.dealCard,
          {
            width: dealW,
            height: dealH,
            left: '50%',
            top: '44%',
            marginLeft: -dealW / 2,
            marginTop: -dealH / 2,
            backgroundColor: colors.card.bg,
            borderColor: colors.brand.primary,
            shadowColor: colors.ink.DEFAULT,
          },
          dealCard,
          dealFloat,
        ]}
      >
        <View style={[styles.dealIcon, { backgroundColor: colors.brand.primary }]}>
          <CircleCheck size={20} color={colors.white} strokeWidth={2.25} />
        </View>
        <CardLabel color={colors.ink.DEFAULT} size={13}>
          {t('onboarding.badge.dealClosed')}
        </CardLabel>
      </Animated.View>

      {/* Growth badge. */}
      <FloatingCard position={{ bottom: '4%', right: '10%' }} animatedStyle={growthChip} compact>
        <TrendingUp size={13} color={colors.success} strokeWidth={2.25} />
        <CardLabel color={colors.success} size={10.5}>
          {t('onboarding.badge.growth')}
        </CardLabel>
      </FloatingCard>
    </View>
  );
}

const styles = StyleSheet.create({
  dealCard: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1.5,
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  dealIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glow: {
    position: 'absolute',
    borderRadius: 999,
  },
});
