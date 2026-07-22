import { Eye, EyeOff, Lock } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { InputField, type InputFieldProps } from '@/components/ui/input-field';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

type PasswordFieldProps = Omit<
  InputFieldProps,
  'secureTextEntry' | 'leftIcon' | 'rightIcon' | 'label'
> & { label?: string };

/**
 * Password input with a lock prefix and a reveal toggle. Wraps {@link InputField}
 * so every password entry (sign in / sign up / reset) looks and behaves the same.
 */
export function PasswordField({ label, autoComplete, ...rest }: PasswordFieldProps) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const [reveal, setReveal] = useState(false);

  const toggle = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={reveal ? t('common.hidePassword') : t('common.showPassword')}
      onPress={() => setReveal((r) => !r)}
      hitSlop={8}
    >
      {reveal ? (
        <EyeOff size={18} color={colors.ink.muted} strokeWidth={2} />
      ) : (
        <Eye size={18} color={colors.ink.muted} strokeWidth={2} />
      )}
    </Pressable>
  );

  return (
    <InputField
      label={label ?? t('common.password')}
      secureTextEntry={!reveal}
      autoCapitalize="none"
      autoComplete={autoComplete ?? 'password'}
      leftIcon={<Lock size={18} color={colors.ink.muted} strokeWidth={2} />}
      rightIcon={toggle}
      {...rest}
    />
  );
}
