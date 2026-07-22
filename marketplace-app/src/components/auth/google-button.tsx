import { ActivityIndicator, Pressable } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Body } from '@/components/ui/typography';
import { useThemeColors } from '@/theme/use-theme-colors';

interface GoogleButtonProps {
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
}

/** Official Google "G" mark (four-color), per Google's Sign-in branding guidelines. */
function GoogleGlyph({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path
        fill="#FFC107"
        d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
      />
      <Path
        fill="#FF3D00"
        d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"
      />
      <Path
        fill="#4CAF50"
        d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"
      />
      <Path
        fill="#1976D2"
        d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
      />
    </Svg>
  );
}

/**
 * "Continue with Google" button. A plain bordered Pressable rendering the official
 * Google "G" mark via `react-native-svg` (pure JS/SVG, Expo-Go safe) — the OAuth
 * itself runs through the web flow (see auth-service), so we avoid the native
 * `@react-native-google-signin` module and its brand SDK entirely.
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
          <GoogleGlyph size={20} />
          <Body className="text-[15px] font-semibold text-ink">Continue with Google</Body>
        </>
      )}
    </Pressable>
  );
}
