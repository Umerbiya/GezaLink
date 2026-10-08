import { useEffect } from 'react';
import {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

/**
 * A single expanding-ring / notification-dot pulse: scales up while fading
 * out, then instantly resets and repeats. Used for the map pin's location
 * ping and the "new offer" notification dot.
 */
export function usePulse(enabled: boolean, options?: { minScale?: number; maxScale?: number; duration?: number }) {
  const { minScale = 1, maxScale = 1.6, duration = 1500 } = options ?? {};
  const t = useSharedValue(0);

  useEffect(() => {
    if (!enabled) {
      cancelAnimation(t);
      t.value = 0;
      return;
    }
    t.value = withRepeat(
      withSequence(withTiming(1, { duration, easing: Easing.out(Easing.ease) }), withTiming(0, { duration: 0 })),
      -1,
      false,
    );
    return () => cancelAnimation(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  return useAnimatedStyle(() => ({
    opacity: 1 - t.value,
    transform: [{ scale: minScale + (maxScale - minScale) * t.value }],
  }));
}
