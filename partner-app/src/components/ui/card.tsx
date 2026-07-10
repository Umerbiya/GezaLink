import React from 'react';
import { Pressable, View, type ViewProps } from 'react-native';

import { cn } from '@/lib/cn';

export function Card({
  className,
  onPress,
  children,
  ...props
}: ViewProps & { onPress?: () => void }) {
  const classes = cn('rounded-card border border-card-border bg-card-bg p-4', className);
  if (onPress) {
    return (
      <Pressable accessibilityRole="button" onPress={onPress} className={cn(classes, 'active:opacity-80')}>
        {children}
      </Pressable>
    );
  }
  return (
    <View className={classes} {...props}>
      {children}
    </View>
  );
}
