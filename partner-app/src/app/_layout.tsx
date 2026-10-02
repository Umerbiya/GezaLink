import '../global.css';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { storageKeys } from '@/config/app-config';
import { isUpdateRequired } from '@/lib/version';
import { AuthProvider, useAuth } from '@/providers/auth-provider';
import { I18nProvider } from '@/providers/i18n-provider';
import { PushProvider } from '@/providers/push-provider';
import { ThemeProvider, useTheme } from '@/providers/theme-provider';
import { AnimatedSplash } from '@/components/branding/animated-splash';
import { MenuProvider } from '@/components/nav/menu-provider';

void SplashScreen.preventAutoHideAsync();

/** Route groups an approved broker is allowed to be inside. */
const APPROVED_GROUPS = new Set([
  '(tabs)',
  'listing',
  'offer',
  'deal',
  'close-deal',
  'agreement',
  'schedule',
  'showing',
  'notifications',
  'notification-preferences',
  'profile',
  'edit-profile',
  'change-password',
]);

function NavigationGate({ children }: { children: React.ReactNode }) {
  const { initializing, session, broker, loadingContext, mustChangePassword } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const [onboardingSeen, setOnboardingSeen] = useState<boolean | null>(null);
  const [updateRequired, setUpdateRequired] = useState<boolean | null>(null);

  useEffect(() => {
    void AsyncStorage.getItem(storageKeys.onboardingSeen).then((v) => setOnboardingSeen(v === 'true'));
    void isUpdateRequired().then(setUpdateRequired);
  }, []);

  const ready = !initializing && onboardingSeen !== null && updateRequired !== null;
  useEffect(() => {
    // Fast path: if state resolves before the JS splash ever mounts, hide the
    // native splash here. Otherwise AnimatedSplash hides it on first layout.
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  useEffect(() => {
    if (initializing || onboardingSeen === null || updateRequired === null) return;
    const group = segments[0];
    const inAuth = group === '(auth)';
    const inApply = group === 'apply';
    const inOnboarding = group === 'onboarding';

    // Below the minimum version — block everything else, regardless of
    // sign-in state. `update-required` is intentionally outside `Stack`'s
    // normal auth/apply/onboarding groups: it's reachable no matter what.
    if (updateRequired) {
      if (group !== 'update-required') router.replace('/update-required');
      return;
    }

    // Signed out ------------------------------------------------------------
    if (!session) {
      if (!onboardingSeen && !inOnboarding && !inApply && !inAuth) {
        router.replace('/onboarding');
      } else if (onboardingSeen && !inAuth && !inApply && !inOnboarding) {
        router.replace('/(auth)/login');
      }
      return;
    }

    // Signed in — forced temp-password change first -------------------------
    if (mustChangePassword) {
      if (group !== 'change-password') router.replace('/change-password');
      return;
    }

    // Wait for the broker context on first load.
    if (loadingContext && broker === null) return;

    // SubCity Admins have no broker application/tier — they are field operators
    // who land straight on their Schedule (they have no broker Dashboard).
    const isSubcityAdmin = broker?.role === 'subcity_admin';
    const isApproved = (broker?.role === 'local_broker' && !!broker?.tier) || isSubcityAdmin;
    if (isApproved) {
      if (!APPROVED_GROUPS.has(group ?? '')) {
        router.replace(isSubcityAdmin ? '/(tabs)/schedule' : '/(tabs)');
      }
      return;
    }

    // Signed in but not an approved broker → application status (allow reapply).
    if (!inApply && group !== 'application-status') router.replace('/application-status');
  }, [
    initializing,
    session,
    broker,
    loadingContext,
    mustChangePassword,
    onboardingSeen,
    updateRequired,
    segments,
    router,
  ]);

  if (!ready) return <AnimatedSplash />;
  return <>{children}</>;
}

function ThemedStatusBar() {
  const { isDark } = useTheme();
  return <StatusBar style={isDark ? 'light' : 'dark'} />;
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
      <SafeAreaProvider>
        <I18nProvider>
        <ThemeProvider>
          <AuthProvider>
            <PushProvider>
              <ThemedStatusBar />
              <NavigationGate>
                <MenuProvider>
                  <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }} />
                </MenuProvider>
              </NavigationGate>
            </PushProvider>
          </AuthProvider>
        </ThemeProvider>
        </I18nProvider>
      </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
