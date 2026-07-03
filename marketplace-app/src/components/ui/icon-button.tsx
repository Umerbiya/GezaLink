import type { ReactNode } from 'react';
import { Pressable, type PressableProps } from 'react-native';

import { cn } from '@/lib/cn';

export interface IconButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  icon: ReactNode;
  /** Accessible label describing the action. */
  accessibilityLabel: string;
  className?: string;
}

/** Circular pressable wrapper for a single icon (headers, card overlays). */
export function IconButton({ icon, accessibilityLabel, className, ...rest }: IconButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      className={cn('h-10 w-10 items-center justify-center rounded-full', className)}
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
      {...rest}
    >
      {icon}
    </Pressable>
  );
}
