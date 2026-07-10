import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '@/lib/cn';

/** Safe-area padded page container with the app background. */
export function Screen({
  children,
  className,
  edges = 'top',
}: {
  children: React.ReactNode;
  className?: string;
  edges?: 'top' | 'none';
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{ paddingTop: edges === 'top' ? insets.top : 0 }}
      className={cn('flex-1 bg-neutral-bg', className)}
    >
      {children}
    </View>
  );
}
