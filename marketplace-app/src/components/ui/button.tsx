import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, type PressableProps, Text } from 'react-native';

import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'lg';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style' | 'disabled'> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  className?: string;
}

const containerStyles: Record<ButtonVariant, string> = {
  primary: 'bg-brand-primary',
  secondary: 'bg-brand-light',
  outline: 'border-[1.5px] border-brand-primary bg-transparent',
  ghost: 'bg-transparent',
  danger: 'bg-danger-bg',
};

const labelStyles: Record<ButtonVariant, string> = {
  primary: 'text-white',
  secondary: 'text-brand-dark',
  outline: 'text-brand-primary',
  ghost: 'text-brand-primary',
  danger: 'text-danger',
};

const sizeStyles: Record<ButtonSize, string> = {
  md: 'h-11 px-5',
  lg: 'h-14 px-6',
};

export function Button({
  label,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  fullWidth = false,
  leftIcon,
  rightIcon,
  className,
  ...rest
}: ButtonProps) {
  const colors = useThemeColors();
  const isDisabled = disabled || loading;
  const spinnerColor =
    variant === 'primary' ? colors.white : variant === 'danger' ? colors.danger : colors.brand.primary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      className={cn(
        'flex-row items-center justify-center gap-2 rounded-field',
        sizeStyles[size],
        containerStyles[variant],
        fullWidth && 'w-full',
        isDisabled && 'opacity-40',
        className,
      )}
      style={({ pressed }) => (pressed && !isDisabled ? { opacity: 0.85 } : undefined)}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator size="small" color={spinnerColor} />
      ) : (
        <>
          {leftIcon}
          <Text numberOfLines={1} className={cn('shrink text-[15px] font-semibold', labelStyles[variant])}>{label}</Text>
          {rightIcon}
        </>
      )}
    </Pressable>
  );
}
