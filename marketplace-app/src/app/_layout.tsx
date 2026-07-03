import '../global.css';

import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { type ReactNode, useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { NetworkBanner } from '@/components/network-banner';
import { ApplicationsProvider } from '@/providers/applications-provider';
import { AuthProvider, useAuth } from '@/providers/auth-provider';
import { FavoritesProvider } from '@/providers/favorites-provider';
import { ListingsProvider } from '@/providers/listings-provider';
import { LocaleProvider } from '@/providers/locale-provider';
import { NotificationsProvider } from '@/providers/notifications-provider';
import { SavedSearchesProvider } from '@/providers/saved-searches-provider';
import { ThemeProvider } from '@/providers/theme-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

// App-wide error fallback (F1) — expo-router renders this when a route subtree throws.
export { ErrorBoundary } from '@/components/error-boundary';

// Anchor the app on the tab navigator. Without this, Expo Router picks the first
// route group alphabetically as the initial route, opening a modal on launch.
export const unstable_settings = {
  initialRouteName: '(tabs)',
};

void SplashScreen.preventAutoHideAsync();

// Keep the native splash up until the persisted Supabase session is restored, so
// the app never flashes a signed-out state before auth initializes (B4 / §2.6.7).
function SessionGate({ children }: { children: ReactNode }) {
  const { initializing } = useAuth();
  useEffect(() => {
    if (!initializing) void SplashScreen.hideAsync();
  }, [initializing]);
  if (initializing) return null;
  return <>{children}</>;
}

function RootStack() {
  const colors = useThemeColors();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.neutral.bg },
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="sign-in" options={{ presentation: 'modal' }} />
      <Stack.Screen name="verify" options={{ presentation: 'modal' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <LocaleProvider>
            <AuthProvider>
          <ListingsProvider>
            <FavoritesProvider>
              <ApplicationsProvider>
                <SavedSearchesProvider>
                  <NotificationsProvider>
                    <SessionGate>
                    <RootStack />
                    <NetworkBanner />
                    </SessionGate>
                  </NotificationsProvider>
                </SavedSearchesProvider>
              </ApplicationsProvider>
            </FavoritesProvider>
          </ListingsProvider>
            </AuthProvider>
          </LocaleProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
