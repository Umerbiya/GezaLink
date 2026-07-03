import { useMemo, useState } from 'react';
import { type LayoutChangeEvent, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { Caption } from '@/components/ui/typography';

const HANDLE = 24; // handle diameter (px)

export interface RangeSliderProps {
  min: number;
  max: number;
  /** Increment values snap to. */
  step: number;
  /** Current low/high; default to the track ends. */
  low?: number;
  high?: number;
  /** Fired on release with the committed, snapped values. */
  onChange: (low: number, high: number) => void;
  /** Renders the min/max value labels (e.g. compact ETB). */
  formatLabel?: (value: number) => string;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Dual-handle range slider on Reanimated + gesture-handler (no extra dep). Handle positions
 * are stored as 0..1 fractions in shared values so they survive track re-measure; drags run
 * on the UI thread and only commit to `onChange` on release. Labels update live via a
 * localized `runOnJS` so the parent doesn't re-render every frame.
 *
 * Shared-value writes use the `.set()` API (not `.value =`) to stay clear of the
 * react-compiler immutability lint.
 */
export function RangeSlider({
  min,
  max,
  step,
  low,
  high,
  onChange,
  formatLabel = (v) => String(v),
}: RangeSliderProps) {
  const span = max - min;
  const [width, setWidth] = useState(0);

  // Fractions (0..1) of the two handles; the source of truth during a drag.
  const lowFrac = useSharedValue(clamp01(((low ?? min) - min) / span));
  const highFrac = useSharedValue(clamp01(((high ?? max) - min) / span));
  // Frac captured at gesture start, so translation is applied relative to it.
  const startFrac = useSharedValue(0);

  // Live labels (local state only — keeps per-frame re-renders inside this component).
  const [loLabel, setLoLabel] = useState(low ?? min);
  const [hiLabel, setHiLabel] = useState(high ?? max);

  const fracToValue = (f: number) => {
    'worklet';
    return Math.round((min + f * span) / step) * step;
  };

  const makePan = (handle: 'low' | 'high') =>
    Gesture.Pan()
      .minDistance(0)
      .onStart(() => {
        startFrac.set(handle === 'low' ? lowFrac.get() : highFrac.get());
      })
      .onUpdate((e) => {
        if (width <= 0) return;
        let f = clamp01(startFrac.get() + e.translationX / width);
        if (handle === 'low') {
          f = Math.min(f, highFrac.get());
          lowFrac.set(f);
          runOnJS(setLoLabel)(fracToValue(f));
        } else {
          f = Math.max(f, lowFrac.get());
          highFrac.set(f);
          runOnJS(setHiLabel)(fracToValue(f));
        }
      })
      .onEnd(() => {
        runOnJS(onChange)(fracToValue(lowFrac.get()), fracToValue(highFrac.get()));
      });

  // Rebuild gestures when the geometry they close over changes.
  const lowPan = useMemo(() => makePan('low'), [width, min, max, step]); // eslint-disable-line react-hooks/exhaustive-deps
  const highPan = useMemo(() => makePan('high'), [width, min, max, step]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeStyle = useAnimatedStyle(() => ({
    left: lowFrac.get() * width,
    width: (highFrac.get() - lowFrac.get()) * width,
  }));
  const lowHandleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: lowFrac.get() * width - HANDLE / 2 }],
  }));
  const highHandleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: highFrac.get() * width - HANDLE / 2 }],
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && w !== width) setWidth(w);
  };

  return (
    <View className="gap-2">
      <View className="flex-row justify-between">
        <Caption className="font-semibold text-ink-secondary">{formatLabel(loLabel)}</Caption>
        <Caption className="font-semibold text-ink-secondary">{formatLabel(hiLabel)}</Caption>
      </View>

      {/* px-3 gutter absorbs the handle's half-width overflow at the track ends. */}
      <View className="px-3">
        <View className="h-6 justify-center" onLayout={onLayout}>
          <View className="absolute left-0 right-0 h-1 rounded-full bg-card-border" />
          <Animated.View style={activeStyle} className="absolute h-1 rounded-full bg-brand-primary" />

          <GestureDetector gesture={lowPan}>
            <Animated.View
              accessibilityRole="adjustable"
              accessibilityLabel="Minimum"
              style={lowHandleStyle}
              className="absolute h-6 w-6 rounded-full border-2 border-brand-primary bg-white shadow-sm"
            />
          </GestureDetector>
          <GestureDetector gesture={highPan}>
            <Animated.View
              accessibilityRole="adjustable"
              accessibilityLabel="Maximum"
              style={highHandleStyle}
              className="absolute h-6 w-6 rounded-full border-2 border-brand-primary bg-white shadow-sm"
            />
          </GestureDetector>
        </View>
      </View>
    </View>
  );
}
