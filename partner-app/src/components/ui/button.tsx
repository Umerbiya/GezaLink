import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { cn } from '@/lib/cn';
import { useThemeColors } from '@/providers/theme-provider';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  disabled?: boolean;
  leftIcon?: React.ReactNode;
  className?: string;
  /** Stable id for tests. RN already derives the accessible name from `label`. */
  testID?: string;
  accessibilityHint?: string;
}

const base = 'flex-row items-center justify-center gap-2 rounded-field';
const sizes: Record<Size, string> = {
  sm: 'px-3 py-2',
  md: 'px-4 py-3',
  lg: 'px-5 py-4',
};
const variants: Record<Variant, string> = {
  primary: 'bg-brand-primary',
  secondary: 'bg-brand-light',
  ghost: 'bg-transparent',
  danger: 'bg-danger',
};
const textColor: Record<Variant, string> = {
  primary: 'text-white',
  secondary: 'text-brand-dark',
  ghost: 'text-ink-secondary',
  danger: 'text-white',
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  leftIcon,
  className,
  testID,
  accessibilityHint,
}: ButtonProps) {
  const colors = useThemeColors();
  const isDisabled = disabled || loading;
  const spinnerColor = variant === 'secondary' || variant === 'ghost' ? colors.brand.dark : colors.white;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      testID={testID}
      disabled={isDisabled}
      onPress={onPress}
      className={cn(
        base,
        sizes[size],
        variants[variant],
        isDisabled && 'opacity-50',
        'active:opacity-80',
        className,
      )}
    >
      {loading ? (
        <ActivityIndicator size="small" color={spinnerColor} />
      ) : (
        <>
          {leftIcon ? <View>{leftIcon}</View> : null}
          <Text className={cn('text-[15px] font-semibold', textColor[variant])}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}
