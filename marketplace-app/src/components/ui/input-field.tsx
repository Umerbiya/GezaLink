import { type ReactNode, useEffect, useState } from 'react';
import { Animated, TextInput, type TextInputProps, View } from 'react-native';

import { cn } from '@/lib/cn';
import { useThemeColors } from '@/theme/use-theme-colors';
import { Caption } from './typography';

export interface InputFieldProps extends Omit<TextInputProps, 'placeholder' | 'style'> {
  label: string;
  error?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  containerClassName?: string;
}

const FIELD_HEIGHT = 64;

/**
 * Filled input with an animated floating label, optional prefix/suffix icons,
 * and an error state. Works controlled (`value`) or uncontrolled.
 */
export function InputField({
  label,
  error,
  leftIcon,
  rightIcon,
  value,
  onFocus,
  onBlur,
  onChangeText,
  containerClassName,
  ...rest
}: InputFieldProps) {
  const colors = useThemeColors();
  const [focused, setFocused] = useState(false);
  const [internalValue, setInternalValue] = useState('');
  const text = value ?? internalValue;
  const hasValue = text.length > 0;
  const floated = focused || hasValue;

  const [anim] = useState(() => new Animated.Value(floated ? 1 : 0));

  useEffect(() => {
    Animated.timing(anim, {
      toValue: floated ? 1 : 0,
      duration: 150,
      useNativeDriver: false,
    }).start();
  }, [floated, anim]);

  const handleFocus: NonNullable<TextInputProps['onFocus']> = (e) => {
    setFocused(true);
    onFocus?.(e);
  };

  const handleBlur: NonNullable<TextInputProps['onBlur']> = (e) => {
    setFocused(false);
    onBlur?.(e);
  };

  const handleChangeText = (next: string) => {
    if (value === undefined) setInternalValue(next);
    onChangeText?.(next);
  };

  const labelLeft = leftIcon ? 44 : 16;
  const borderClass = error
    ? 'border-danger'
    : focused
      ? 'border-brand-primary'
      : 'border-card-border';

  return (
    <View className={containerClassName}>
      <View
        className={cn('relative rounded-field border bg-card-bg', borderClass)}
        style={{ height: FIELD_HEIGHT }}
      >
        {leftIcon ? (
          <View className="absolute bottom-0 left-4 top-0 justify-center">{leftIcon}</View>
        ) : null}

        <Animated.Text
          allowFontScaling
          style={{
            position: 'absolute',
            left: labelLeft,
            top: anim.interpolate({ inputRange: [0, 1], outputRange: [21, 9] }),
            fontSize: anim.interpolate({ inputRange: [0, 1], outputRange: [15, 12] }),
            color: error
              ? colors.danger
              : anim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [colors.ink.muted, colors.brand.primary],
                }),
          }}
        >
          {label}
        </Animated.Text>

        <TextInput
          value={value}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onChangeText={handleChangeText}
          placeholderTextColor={colors.ink.muted}
          style={{
            position: 'absolute',
            left: labelLeft,
            right: rightIcon ? 44 : 16,
            top: 24,
            bottom: 8,
            fontSize: 15,
            color: colors.ink.DEFAULT,
            padding: 0,
          }}
          {...rest}
        />

        {rightIcon ? (
          <View className="absolute bottom-0 right-4 top-0 justify-center">{rightIcon}</View>
        ) : null}
      </View>

      {error ? <Caption className="ml-1 mt-1.5 text-danger">{error}</Caption> : null}
    </View>
  );
}
