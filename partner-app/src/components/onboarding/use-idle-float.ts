import { useEffect } from 'react';
import {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

/**
 * Continuous, subtle vertical float for a floating card/illustration layer.
 * Only runs while `enabled` (slide is active + reduce-motion is off) — other
 * slides' layers stay still so we're never animating off-screen scenes.
 */
export function useIdleFloat(
  enabled: boolean,
  options?: { amplitude?: number; duration?: number; delay?: number },
) {
  const { amplitude = 5, duration = 2200, delay = 0 } = options ?? {};
  const translateY = useSharedValue(0);

  useEffect(() => {
    if (!enabled) {
      cancelAnimation(translateY);
      translateY.value = withTiming(0, { duration: 200 });
      return;
    }
    translateY.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(-amplitude, { duration, easing: Easing.inOut(Easing.sin) }),
          withTiming(amplitude, { duration, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
        true,
      ),
    );
    return () => cancelAnimation(translateY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  return useAnimatedStyle(() => ({ transform: [{ translateY: translateY.value }] }));
}
