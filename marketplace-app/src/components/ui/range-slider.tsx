import { useEffect, useRef, useState } from 'react';
import { type LayoutChangeEvent, PanResponder, View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { useThemeColors } from '@/theme/use-theme-colors';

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

/** Finite-number guard with a fallback — keeps NaN/undefined out of the slider math. */
const safeNumber = (v: number | undefined, fallback: number) => (Number.isFinite(v) ? (v as number) : fallback);

/**
 * Dual-handle range slider built on the plain RN `PanResponder` + state — not
 * react-native-gesture-handler/Reanimated worklets. This project has already hit hard,
 * silent native crashes from Reanimated layout/gesture worklets under Expo Go (see the
 * note in `components/onboarding/scenes.tsx`), so interactive drag UI here intentionally
 * stays on the plain JS-thread responder system, which has no such history.
 *
 * PanResponder tracks each drag's dx/dy internally *inside its own instance*, so each
 * handle's responder is created exactly once (`useState` lazy init) and kept for the
 * component's lifetime — recreating it on every render (e.g. inside the render body, or
 * a `useMemo` with per-render deps) would reset that internal tracking mid-drag and
 * produce jumpy/incorrect positions. The handlers read live values through refs kept in
 * sync on every render, so the one long-lived instance still always acts on fresh data.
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
  const colors = useThemeColors();

  // `min`/`max`/`step` ultimately trace back to live listing data — guard against
  // NaN/undefined/degenerate ranges so a bad dataset can't feed the drag math.
  const safeMin = safeNumber(min, 0);
  const safeMaxRaw = safeNumber(max, safeMin + 1);
  const safeMax = safeMaxRaw > safeMin ? safeMaxRaw : safeMin + 1;
  const safeStep = (() => {
    const s = safeNumber(step, 1);
    return s > 0 ? s : 1;
  })();
  const span = safeMax - safeMin;

  const [width, setWidth] = useState(0);
  const widthRef = useRef(width);
  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  // Fractions (0..1) of the two handles — state drives the visible position; refs let
  // the long-lived PanResponder instances read the latest value from inside a drag.
  const [lowFrac, setLowFrac] = useState(() => clamp01((safeNumber(low, safeMin) - safeMin) / span));
  const [highFrac, setHighFrac] = useState(() => clamp01((safeNumber(high, safeMax) - safeMin) / span));
  const lowFracRef = useRef(lowFrac);
  const highFracRef = useRef(highFrac);
  useEffect(() => {
    lowFracRef.current = lowFrac;
    highFracRef.current = highFrac;
  }, [lowFrac, highFrac]);
  // Frac captured when a drag starts, so translation is applied relative to it.
  const startFracRef = useRef(0);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const fracToValue = (f: number) => Math.round((safeMin + f * span) / safeStep) * safeStep;
  const fracToValueRef = useRef(fracToValue);
  useEffect(() => {
    fracToValueRef.current = fracToValue;
  });

  // The two PanResponder instances are built exactly once (see the doc comment above) and
  // read every live value through the refs kept in sync above, so eslint's static ref-in-render
  // check can't see that these closures only ever run later, inside real gesture callbacks.
  // eslint-disable-next-line react-hooks/refs
  const [lowResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        startFracRef.current = lowFracRef.current;
      },
      onPanResponderMove: (_evt, gesture) => {
        const w = widthRef.current;
        if (!(w > 0)) return;
        const f = Math.min(clamp01(startFracRef.current + gesture.dx / w), highFracRef.current);
        lowFracRef.current = f;
        setLowFrac(f);
      },
      onPanResponderRelease: () => {
        onChangeRef.current(fracToValueRef.current(lowFracRef.current), fracToValueRef.current(highFracRef.current));
      },
      onPanResponderTerminate: () => {
        onChangeRef.current(fracToValueRef.current(lowFracRef.current), fracToValueRef.current(highFracRef.current));
      },
    }),
  );
  // eslint-disable-next-line react-hooks/refs
  const [highResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        startFracRef.current = highFracRef.current;
      },
      onPanResponderMove: (_evt, gesture) => {
        const w = widthRef.current;
        if (!(w > 0)) return;
        const f = Math.max(clamp01(startFracRef.current + gesture.dx / w), lowFracRef.current);
        highFracRef.current = f;
        setHighFrac(f);
      },
      onPanResponderRelease: () => {
        onChangeRef.current(fracToValueRef.current(lowFracRef.current), fracToValueRef.current(highFracRef.current));
      },
      onPanResponderTerminate: () => {
        onChangeRef.current(fracToValueRef.current(lowFracRef.current), fracToValueRef.current(highFracRef.current));
      },
    }),
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && w !== width) setWidth(w);
  };

  return (
    <View className="gap-2">
      <View className="flex-row justify-between">
        <Caption className="font-semibold" style={{ color: colors.ink.secondary }}>
          {formatLabel(fracToValue(lowFrac))}
        </Caption>
        <Caption className="font-semibold" style={{ color: colors.ink.secondary }}>
          {formatLabel(fracToValue(highFrac))}
        </Caption>
      </View>

      {/* px-3 gutter absorbs the handle's half-width overflow at the track ends. */}
      <View className="px-3">
        <View className="h-6 justify-center" onLayout={onLayout}>
          <View className="absolute left-0 right-0 h-1 rounded-full" style={{ backgroundColor: colors.card.border }} />
          <View
            className="absolute h-1 rounded-full"
            style={{
              left: lowFrac * width,
              width: (highFrac - lowFrac) * width,
              backgroundColor: colors.brand.primary,
            }}
          />

          <View
            {...lowResponder.panHandlers}
            accessibilityRole="adjustable"
            accessibilityLabel="Minimum"
            className="absolute h-6 w-6 rounded-full border-2 shadow-sm"
            style={{
              transform: [{ translateX: lowFrac * width - HANDLE / 2 }],
              borderColor: colors.brand.primary,
              backgroundColor: colors.white,
            }}
          />
          <View
            {...highResponder.panHandlers}
            accessibilityRole="adjustable"
            accessibilityLabel="Maximum"
            className="absolute h-6 w-6 rounded-full border-2 shadow-sm"
            style={{
              transform: [{ translateX: highFrac * width - HANDLE / 2 }],
              borderColor: colors.brand.primary,
              backgroundColor: colors.white,
            }}
          />
        </View>
      </View>
    </View>
  );
}
