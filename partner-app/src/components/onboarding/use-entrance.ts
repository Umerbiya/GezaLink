import { useEffect } from 'react';
import { useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';

interface EntranceOptions {
  /** Stagger delay (ms) before this layer starts animating in. */
  delay?: number;
  /** Starting vertical offset (px) it settles down/up from. */
  translateY?: number;
  /** Starting scale it grows in from. */
  scale?: number;
  spring?: { damping: number; stiffness: number; mass?: number };
}

const DEFAULT_SPRING = { damping: 14, stiffness: 120, mass: 0.9 };

/**
 * Staggered fade + rise + scale-in, replayed each time a slide becomes
 * `active` so revisiting a page feels alive rather than static.
 */
export function useEntrance(active: boolean, options?: EntranceOptions) {
  const { delay = 0, translateY: fromY = 18, scale: fromScale = 0.94, spring = DEFAULT_SPRING } = options ?? {};
  const progress = useSharedValue(0);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (reduceMotion) {
      progress.value = withTiming(active ? 1 : 0, { duration: 120 });
      return;
    }
    if (active) {
      progress.value = withDelay(delay, withSpring(1, spring));
    } else {
      progress.value = withTiming(0, { duration: 180 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, reduceMotion]);

  return useAnimatedStyle(() => {
    const t = progress.value;
    return {
      opacity: t,
      transform: [{ translateY: (1 - t) * fromY }, { scale: fromScale + (1 - fromScale) * t }],
    };
  });
}
