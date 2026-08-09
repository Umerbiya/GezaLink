import React from 'react';
import { TextInput, type TextInputProps, View } from 'react-native';

import { cn } from '@/lib/cn';
import { useThemeColors } from '@/providers/theme-provider';
import { Caption } from './typography';

export interface InputProps extends TextInputProps {
  label?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  containerClassName?: string;
  leftIcon?: React.ReactNode;
}

export function Input({
  label,
  hint,
  error,
  required,
  containerClassName,
  className,
  multiline,
  leftIcon,
  ...props
}: InputProps) {
  const colors = useThemeColors();
  return (
    <View className={cn('gap-1.5', containerClassName)}>
      {label ? (
        <Caption className="font-medium text-ink-secondary">
          {label}
          {required ? <Caption className="text-brand-primary"> *</Caption> : null}
        </Caption>
      ) : null}
      <View className="relative justify-center">
        {leftIcon ? <View className="absolute left-3.5 z-10">{leftIcon}</View> : null}
        <TextInput
          placeholderTextColor={colors.ink.muted}
          multiline={multiline}
          className={cn(
            'rounded-field border bg-card-bg text-[15px] text-ink',
            leftIcon ? 'pl-10 pr-4' : 'px-4',
            multiline ? 'min-h-[96px] py-3' : 'py-3',
            error ? 'border-danger' : 'border-card-border',
            className,
          )}
          {...props}
        />
      </View>
      {error ? <Caption className="text-danger">{error}</Caption> : hint ? <Caption>{hint}</Caption> : null}
    </View>
  );
}
