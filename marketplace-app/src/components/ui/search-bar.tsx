import { Search } from 'lucide-react-native';
import { Pressable, TextInput, View } from 'react-native';

import { cn } from '@/lib/cn';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export interface SearchBarProps {
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  /** When set, the bar is a non-editable button (navigates to the search screen). */
  onPress?: () => void;
  autoFocus?: boolean;
  className?: string;
  onFocus?: () => void;
  onBlur?: () => void;
  /** The keyboard's Search key. */
  onSubmitEditing?: () => void;
}

/** Rounded search field. Acts as a button when `onPress` is provided. */
export function SearchBar({
  value,
  onChangeText,
  placeholder,
  onPress,
  autoFocus,
  className,
  onFocus,
  onBlur,
  onSubmitEditing,
}: SearchBarProps) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const hint = placeholder ?? t('search.placeholder');
  const inner = (
    <View
      className={cn(
        'h-12 flex-row items-center gap-2.5 rounded-pill border border-card-border bg-card-bg px-4',
        className,
      )}
    >
      <Search size={18} color={colors.ink.muted} strokeWidth={2} />
      {onPress ? (
        <View className="flex-1 justify-center">
          <TextInput
            editable={false}
            pointerEvents="none"
            placeholder={hint}
            placeholderTextColor={colors.ink.muted}
            style={{ fontSize: 15, color: colors.ink.DEFAULT, padding: 0 }}
          />
        </View>
      ) : (
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={hint}
          placeholderTextColor={colors.ink.muted}
          autoFocus={autoFocus}
          onFocus={onFocus}
          onBlur={onBlur}
          onSubmitEditing={onSubmitEditing}
          returnKeyType="search"
          style={{ flex: 1, fontSize: 15, color: colors.ink.DEFAULT, padding: 0 }}
        />
      )}
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityRole="search"
        onPress={onPress}
        style={({ pressed }) => (pressed ? { opacity: 0.9 } : undefined)}
      >
        {inner}
      </Pressable>
    );
  }
  return inner;
}
