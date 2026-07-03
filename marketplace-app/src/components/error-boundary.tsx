import type { ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';

import { captureError } from '@/lib/telemetry';
import { colors } from '@/theme/tokens';

/**
 * App-wide fallback (F1). Rendered by expo-router when a route subtree throws; uses
 * inline styles (no NativeWind/context) so it works even if a provider is the failure.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    captureError(error, { boundary: 'root' });
  }, [error]);

  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.neutral.bg,
        padding: 32,
        gap: 12,
      }}
    >
      <Text style={{ fontSize: 18, fontWeight: '700', color: colors.ink.DEFAULT }}>
        Something went wrong
      </Text>
      <Text style={{ fontSize: 14, lineHeight: 20, color: colors.ink.secondary, textAlign: 'center' }}>
        An unexpected error occurred. Please try again.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={retry}
        style={{
          marginTop: 8,
          backgroundColor: colors.brand.primary,
          borderRadius: 14,
          paddingHorizontal: 20,
          paddingVertical: 12,
        }}
      >
        <Text style={{ color: colors.white, fontWeight: '600' }}>Try again</Text>
      </Pressable>
    </View>
  );
}
