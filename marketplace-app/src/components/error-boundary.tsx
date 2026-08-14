import type { ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ERROR_CONTENT, ERROR_FALLBACK_TEXT } from '@/components/errors/error-content';
import { classifyError } from '@/lib/errors';
import { captureError } from '@/lib/telemetry';
import { colors } from '@/theme/tokens';

/**
 * App-wide fallback (F1). Rendered by expo-router when a route subtree throws;
 * uses inline styles (no NativeWind/context) so it works even if a provider —
 * including `LocaleProvider`/`ThemeProvider` — is the thing that threw. For the
 * same reason it can't use `ErrorView` (`components/errors/error-view.tsx`),
 * which depends on `useTranslation`/`useAuth`/`useNetwork`: it renders from the
 * plain-English `ERROR_FALLBACK_TEXT` table instead of `t()`, and its retry
 * button is expo-router's own `retry()` rather than a provider-aware reload.
 *
 * `classifyError` is run with `isOnline: true` since a render-time throw is
 * essentially never a network error (those are caught async inside the data
 * providers) — this exists mainly so an explicitly-thrown `AppError` (e.g.
 * `new AppError('maintenance', …)`) still renders its correct icon/copy here
 * instead of a generic "unexpected" screen.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const kind = classifyError(error, true);
  const { Icon, tone } = ERROR_CONTENT[kind];
  const text = ERROR_FALLBACK_TEXT[kind];
  const iconColor = tone === 'danger' ? colors.danger : colors.brand.primary;
  const iconBg = tone === 'danger' ? `${colors.danger}1F` : colors.brand.tint;

  useEffect(() => {
    captureError(error, { boundary: 'root', kind });
  }, [error, kind]);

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
      <View
        style={{
          height: 64,
          width: 64,
          borderRadius: 32,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: iconBg,
          marginBottom: 4,
        }}
      >
        <Icon size={28} color={iconColor} strokeWidth={2} />
      </View>
      <Text style={{ fontSize: 18, fontWeight: '700', color: colors.ink.DEFAULT, textAlign: 'center' }}>
        {text.title}
      </Text>
      <Text style={{ fontSize: 14, lineHeight: 20, color: colors.ink.secondary, textAlign: 'center' }}>
        {text.description}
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
