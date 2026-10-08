import { Bell, Building2, CalendarClock, MapPin, User, Wallet } from 'lucide-react-native';
import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg from 'react-native-svg';

import { DrawnPath } from '@/components/onboarding/DrawnPath';
import { CardIcon, CardLabel, FloatingCard, NodeChip } from '@/components/onboarding/FloatingCard';
import { useEntrance } from '@/components/onboarding/use-entrance';
import { useIdleFloat } from '@/components/onboarding/use-idle-float';
import { usePulse } from '@/components/onboarding/use-pulse';
import { useT } from '@/providers/i18n-provider';
import { useThemeColors } from '@/providers/theme-provider';
import type { ThemeColors } from '@/theme/tokens';

const VIEWBOX = 220;
const LINE_LENGTH = 100;

/** A skeleton "text line" placeholder — reads as abstract UI content without
 * needing translated micro-copy baked into the illustration. */
function TextBar({ width, color }: { width: number; color: string }) {
  return <View style={{ width, height: 6, borderRadius: 3, backgroundColor: color }} />;
}

/** "New Offer" → "In Progress" status crossfade, telling the story beat
 * without requiring a scroll-linked trigger. */
function StatusChip({
  active,
  colors,
  t,
}: {
  active: boolean;
  colors: ThemeColors;
  t: ReturnType<typeof useT>;
}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    if (active) {
      progress.value = 0;
      progress.value = withDelay(1500, withTiming(1, { duration: 420 }));
    } else {
      progress.value = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const newStyle = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  const progressStyle = useAnimatedStyle(() => ({ opacity: progress.value }));

  return (
    <View style={styles.statusWrap}>
      <View>
        <Animated.View style={[styles.statusDot, { backgroundColor: colors.brand.primary }, newStyle]} />
        <Animated.View style={[styles.statusDot, styles.statusDotStacked, { backgroundColor: colors.success }, progressStyle]} />
      </View>
      <View>
        <Animated.Text style={[styles.statusText, { color: colors.brand.dark }, newStyle]}>
          {t('onboarding.badge.newOffer')}
        </Animated.Text>
        <Animated.Text style={[styles.statusText, styles.statusTextStacked, { color: colors.success }, progressStyle]}>
          {t('onboarding.badge.inProgress')}
        </Animated.Text>
      </View>
    </View>
  );
}

/** OFFERS — a broker's phone receiving a live offer, connected visually to a
 * customer and a property. Page 2: "Turn Interest Into Action". */
export function AnimatedOfferScene({ active, size }: { active: boolean; size: number }) {
  const colors = useThemeColors();
  const t = useT();
  const reduceMotion = useReducedMotion();
  const idle = active && !reduceMotion;

  const phone = useEntrance(active, { delay: 0, translateY: 22, scale: 0.93 });
  const rowA = useEntrance(active, { delay: 300, translateY: 8 });
  const rowB = useEntrance(active, { delay: 360, translateY: 8 });
  const rowC = useEntrance(active, { delay: 420, translateY: 8 });
  const notification = useEntrance(active, { delay: 220, translateY: -28 });
  const customerChip = useEntrance(active, { delay: 480, translateY: 6, scale: 0.7 });
  const propertyChip = useEntrance(active, { delay: 520, translateY: 6, scale: 0.7 });
  const viewingCard = useEntrance(active, { delay: 1050, translateY: 14 });

  const phoneFloat = useIdleFloat(idle, { amplitude: 4, duration: 3000 });
  const notifPulseDot = usePulse(idle, { maxScale: 2.2, duration: 1600 });

  // Connector-line draw-in (customer -> phone -> property).
  const linePct = useSharedValue(0);
  useEffect(() => {
    if (active) {
      linePct.value = reduceMotion ? 1 : 0;
      if (!reduceMotion) linePct.value = withDelay(560, withTiming(1, { duration: 700 }));
    } else {
      linePct.value = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, reduceMotion]);

  const phoneW = Math.round(size * 0.42);
  const phoneH = Math.round(size * 0.72);

  return (
    <View style={{ width: size, height: size }}>
      {/* Connector lines — drawn under the phone/chips. */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width={size} height={size} viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}>
          <DrawnPath d="M32,98 Q62,82 92,106" color={colors.brand.primary} progress={linePct} length={LINE_LENGTH} />
          <DrawnPath d="M128,106 Q160,68 188,80" color={colors.brand.primary} progress={linePct} length={LINE_LENGTH} />
        </Svg>
      </View>

      {/* Phone frame. */}
      <Animated.View
        style={[
          styles.phone,
          {
            width: phoneW,
            height: phoneH,
            left: '50%',
            top: '50%',
            marginLeft: -phoneW / 2,
            marginTop: -phoneH / 2 + 6,
            backgroundColor: colors.card.bg,
            borderColor: colors.card.border,
            shadowColor: colors.ink.DEFAULT,
          },
          phone,
          phoneFloat,
        ]}
      >
        <View style={[styles.phoneNotch, { backgroundColor: colors.ink.muted }]} />

        <StatusChip active={active} colors={colors} t={t} />

        <Animated.View style={[styles.phoneRow, rowA]}>
          <View style={[styles.avatarSm, { backgroundColor: colors.brand.tint }]}>
            <User size={12} color={colors.brand.primary} strokeWidth={2.25} />
          </View>
          <TextBar width={phoneW * 0.4} color={colors.ink.muted} />
        </Animated.View>
        <Animated.View style={[styles.phoneRow, rowB]}>
          <View style={[styles.avatarSm, { backgroundColor: colors.brand.tint }]}>
            <MapPin size={12} color={colors.brand.primary} strokeWidth={2.25} />
          </View>
          <TextBar width={phoneW * 0.3} color={colors.ink.muted} />
        </Animated.View>
        <Animated.View style={[styles.phoneRow, rowC]}>
          <View style={[styles.avatarSm, { backgroundColor: colors.brand.tint }]}>
            <Wallet size={12} color={colors.brand.primary} strokeWidth={2.25} />
          </View>
          <TextBar width={phoneW * 0.34} color={colors.ink.muted} />
        </Animated.View>

        <View style={[styles.phoneCta, { backgroundColor: colors.brand.primary }]} />
      </Animated.View>

      {/* Incoming offer notification. */}
      <FloatingCard position={{ top: '4%', left: '20%' }} animatedStyle={notification} compact>
        <View>
          <Bell size={13} color={colors.brand.primary} strokeWidth={2.25} />
          <Animated.View style={[styles.notifDot, { backgroundColor: colors.danger }, notifPulseDot]} />
          <View style={[styles.notifDotCore, { backgroundColor: colors.danger }]} />
        </View>
        <CardLabel color={colors.brand.dark} size={10.5}>
          {t('onboarding.badge.newOffer')}
        </CardLabel>
      </FloatingCard>

      {/* Customer node. */}
      <NodeChip position={{ top: '42%', left: '6%' }} animatedStyle={customerChip} borderColor={colors.brand.primary}>
        <User size={16} color={colors.brand.primary} strokeWidth={2} />
      </NodeChip>

      {/* Property node. */}
      <NodeChip position={{ top: '32%', right: '4%' }} animatedStyle={propertyChip} borderColor={colors.brand.primary}>
        <Building2 size={16} color={colors.brand.primary} strokeWidth={2} />
      </NodeChip>

      {/* Viewing card. */}
      <FloatingCard position={{ bottom: '6%', left: '10%' }} animatedStyle={viewingCard}>
        <CardIcon tint={colors.brand.tint}>
          <CalendarClock size={14} color={colors.brand.primary} strokeWidth={2} />
        </CardIcon>
        <CardLabel color={colors.brand.dark}>{t('onboarding.badge.viewing')}</CardLabel>
      </FloatingCard>
    </View>
  );
}

const styles = StyleSheet.create({
  phone: {
    position: 'absolute',
    borderRadius: 26,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 8,
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  phoneNotch: {
    alignSelf: 'center',
    width: 34,
    height: 4,
    borderRadius: 2,
    opacity: 0.3,
    marginBottom: 2,
  },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  avatarSm: {
    width: 20,
    height: 20,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  phoneCta: {
    marginTop: 'auto',
    height: 22,
    borderRadius: 11,
  },
  statusWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
    height: 14,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusDotStacked: {
    position: 'absolute',
    top: 0,
  },
  statusText: {
    fontSize: 10,
    fontWeight: '700',
  },
  statusTextStacked: {
    position: 'absolute',
    top: 0,
  },
  notifDot: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  notifDotCore: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
});
