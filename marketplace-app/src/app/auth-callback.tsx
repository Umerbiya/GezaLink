import * as Linking from 'expo-linking';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { completeOAuthRedirect } from '@/services/auth-service';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * Fallback landing spot for the Google OAuth deep link (`gezalink://auth-callback`
 * or, in Expo Go, `exp://.../--/auth-callback`).
 *
 * `signInWithGoogle` normally captures this redirect itself via
 * `WebBrowser.openAuthSessionAsync`'s promise. But on Android, the OS can also
 * hand the same deep link to expo-router's own linking listener — without this
 * route registered, that lands on `+not-found` instead of quietly completing
 * the session. This screen is the safety net: it finishes the session (a no-op
 * if `signInWithGoogle` already did) and the root layout's `Stack.Protected`
 * guard swaps to the signed-in app the moment the session lands.
 */
export default function AuthCallbackScreen() {
  const colors = useThemeColors();
  const url = Linking.useURL();
  const handled = useRef(false);

  useEffect(() => {
    if (!url || handled.current) return;
    handled.current = true;
    void completeOAuthRedirect(url);
  }, [url]);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: colors.neutral.bg }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.brand.primary} />
      </View>
    </SafeAreaView>
  );
}
