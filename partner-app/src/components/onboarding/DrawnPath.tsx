import React from 'react';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import { Path } from 'react-native-svg';

const AnimatedPath = Animated.createAnimatedComponent(Path);

interface DrawnPathProps {
  d: string;
  color: string;
  /** 0 → 1 shared value driving the draw-in. */
  progress: SharedValue<number>;
  strokeWidth?: number;
  opacity?: number;
  /** Approximate path length in SVG units — only needs to exceed the real length. */
  length?: number;
}

/**
 * An SVG path that "draws in" via animated stroke-dashoffset, gated by a 0→1
 * progress value — used for the customer/property connector lines (Offer
 * scene) and the upward growth line (Deal scene).
 */
export function DrawnPath({ d, color, progress, strokeWidth = 2, opacity = 0.55, length = 100 }: DrawnPathProps) {
  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: length - progress.value * length,
  }));
  return (
    <AnimatedPath
      d={d}
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
      opacity={opacity}
      strokeDasharray={length}
      animatedProps={animatedProps}
    />
  );
}
