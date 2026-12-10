import { useRef, useState } from 'react';
import { Pressable, TextInput, type TextInputInstance, View } from 'react-native';

import { Body } from '@/components/ui/typography';
import { useThemeColors } from '@/theme/use-theme-colors';

interface OtpInputProps {
  value: string;
  onChangeText: (next: string) => void;
  length?: number;
  autoFocus?: boolean;
  error?: boolean;
  /** Fired when the field is filled to `length` (e.g. on paste/autofill). */
  onComplete?: (code: string) => void;
}

/**
 * Segmented OTP field. A single hidden `TextInput` sits over `length` visual
 * cells, so OS paste and SMS autofill (`oneTimeCode` / `sms-otp`) drop the whole
 * code in at once, while non-digits are stripped. Tapping anywhere refocuses it.
 */
export function OtpInput({
  value,
  onChangeText,
  length = 6,
  autoFocus = true,
  error = false,
  onComplete,
}: OtpInputProps) {
  const colors = useThemeColors();
  const inputRef = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);

  const handleChange = (raw: string) => {
    const next = raw.replace(/\D/g, '').slice(0, length);
    onChangeText(next);
    if (next.length === length) onComplete?.(next);
  };

  const cells = Array.from({ length }, (_, i) => i);

  return (
    <Pressable onPress={() => inputRef.current?.focus()} accessibilityRole="none">
      <View className="flex-row justify-between" style={{ gap: 8 }}>
        {cells.map((i) => {
          const char = value[i] ?? '';
          const isActive = focused && (i === value.length || (value.length === length && i === length - 1));
          const borderColor = error
            ? colors.danger
            : isActive
              ? colors.brand.primary
              : colors.card.border;
          return (
            <View
              key={i}
              className="flex-1 items-center justify-center rounded-xl bg-card-bg"
              style={{ height: 60, borderWidth: isActive ? 2 : 1, borderColor }}
            >
              <Body className="text-[24px] font-bold text-ink">{char}</Body>
            </View>
          );
        })}
      </View>

      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={handleChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType="number-pad"
        maxLength={length}
        autoFocus={autoFocus}
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        caretHidden
        // Visually hidden but still interactive/focusable and autofill-eligible.
        style={{ position: 'absolute', width: 1, height: 1, opacity: 0, top: 0, left: 0 }}
      />
    </Pressable>
  );
}
