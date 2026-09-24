import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedGraphic } from '@/components/ui/themed-graphic';
import { useTheme } from '@/providers/theme-provider';

// Kept in sync with the expo-splash-screen `backgroundColor` / `dark.backgroundColor`
// values in app.json so the native splash hands off to this JS splash without a
// color flash.
const SPLASH_BG = { light: '#FFFFFF', dark: '#0B1026' } as const;

/**
 * In-app splash shown by `NavigationGate` while auth/onboarding state resolves.
 * It mirrors the native splash (same background + centered icon) and adds the
 * footer branding that the native `expo-splash-screen` plugin can't render.
 * Hiding the native splash on first layout lets this component take over seamlessly.
 */
export function AnimatedSplash() {
  const { isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(opacity, {
      toValue: 1,
      duration: 320,
      useNativeDriver: true,
    }).start();
  }, [opacity]);

  const onLayout = useCallback(() => {
    // Native splash was held via preventAutoHideAsync(); reveal this one now.
    void SplashScreen.hideAsync();
  }, []);

  return (
    <View
      onLayout={onLayout}
      style={[styles.root, { backgroundColor: isDark ? SPLASH_BG.dark : SPLASH_BG.light }]}
    >
      <Animated.View style={[styles.content, { opacity }]}>
        <ThemedGraphic name="splash-icon" width={200} height={200} />
      </Animated.View>
      <Animated.View
        style={[styles.footer, { opacity, paddingBottom: insets.bottom + 24 }]}
      >
        <ThemedGraphic name="splash-footer" width={160} height={40} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
});
