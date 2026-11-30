import '../global.css';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { I18nProvider } from '@/providers/i18n-provider';
import { ThemeProvider, useTheme } from '@/providers/theme-provider';

function ThemedStatusBar() {
  const { isDark } = useTheme();
  return <StatusBar style={isDark ? 'light' : 'dark'} />;
}

/**
 * Final release (v2 plan S1.2): the app is retired and shows one screen. No auth, push, version
 * gate or API client is mounted, so this build makes no network calls.
 */
export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <ThemeProvider>
          <ThemedStatusBar />
          <Stack screenOptions={{ headerShown: false }} />
        </ThemeProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
