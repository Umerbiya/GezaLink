import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { Body } from '@/components/ui/typography';
import { useThemeColors } from '@/theme/use-theme-colors';

interface GoogleButtonProps {
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
}

/**
 * "Continue with Google" button. Deliberately a plain bordered Pressable with a
 * text glyph — the OAuth itself runs through the web flow (see auth-service), so
 * we avoid the native `@react-native-google-signin` module and its brand SDK,
 * keeping this Expo-Go safe. Swap the glyph for the official mark asset later.
 */
export function GoogleButton({ onPress, loading = false, disabled = false }: GoogleButtonProps) {
  const colors = useThemeColors();
  const isDisabled = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      className="h-14 flex-row items-center justify-center gap-3 rounded-field border border-card-border bg-card-bg px-6"
      style={({ pressed }) => (pressed && !isDisabled ? { opacity: 0.7 } : isDisabled ? { opacity: 0.5 } : undefined)}
    >
      {loading ? (
        <ActivityIndicator size="small" color={colors.brand.primary} />
      ) : (
        <>
          {/* Google "G" glyph placeholder — replace with the official logo asset. */}
          <View className="h-5 w-5 items-center justify-center rounded-sm">
            <Text style={{ fontSize: 18, fontWeight: '700', color: '#4285F4' }}>G</Text>
          </View>
          <Body className="text-[15px] font-semibold text-ink">Continue with Google</Body>
        </>
      )}
    </Pressable>
  );
}
