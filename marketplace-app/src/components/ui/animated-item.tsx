import type { ReactNode } from 'react';
import Animated, { FadeInDown } from 'react-native-reanimated';

export interface AnimatedItemProps {
  /** Position in a list; used to stagger the entrance. */
  index?: number;
  children: ReactNode;
}

/** Staggered fade-in-up entrance for list items (polish pass). */
export function AnimatedItem({ index = 0, children }: AnimatedItemProps) {
  return (
    <Animated.View entering={FadeInDown.springify().damping(18).delay(Math.min(index, 8) * 45)}>
      {children}
    </Animated.View>
  );
}
