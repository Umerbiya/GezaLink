import { useEffect, useState } from 'react';
import { Animated, type StyleProp, type ViewStyle } from 'react-native';
import { View } from 'react-native';

import { cn } from '@/lib/cn';

export interface SkeletonProps {
  className?: string;
  style?: StyleProp<ViewStyle>;
}

/** Pulsing placeholder block (uses RN Animated opacity — no worklets). */
export function Skeleton({ className, style }: SkeletonProps) {
  const [opacity] = useState(() => new Animated.Value(0.5));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.5, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return <Animated.View className={cn('rounded-md bg-card-border', className)} style={[{ opacity }, style]} />;
}

/** Card-shaped skeleton matching PropertyCard, for listing feeds. */
export function PropertyCardSkeleton() {
  return (
    <View className="overflow-hidden rounded-card border border-card-border bg-card-bg">
      <Skeleton className="h-52 w-full rounded-none" />
      <View className="gap-2.5 p-4">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
        <Skeleton className="mt-1 h-3 w-2/3" />
      </View>
    </View>
  );
}
