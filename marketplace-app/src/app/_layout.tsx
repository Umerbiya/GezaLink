import '../global.css';

import { type Href, Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { type ReactNode, useEffect, useRef } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AnimatedSplash } from '@/components/branding/animated-splash';
import { ErrorView } from '@/components/errors/error-view';
import { NetworkBanner } from '@/components/network-banner';
import { useErrorRetry } from '@/hooks/use-error-retry';
import { takeOnboardingIntent } from '@/lib/onboarding';
import { firstScreenFor } from '@/lib/onboarding-intent';
import { UpdateGate } from '@/app/update-required';
import { AuthProvider, useAuth } from '@/providers/auth-provider';
import { FavoritesProvider } from '@/providers/favorites-provider';
import { InboxProvider } from '@/providers/inbox-provider';
import { ListingsProvider } from '@/providers/listings-provider';
import { LocaleProvider } from '@/providers/locale-provider';
import { MaintenanceProvider, useMaintenance } from '@/providers/maintenance-provider';
import { NetworkProvider } from '@/providers/network-provider';
import { NotificationsProvider } from '@/providers/notifications-provider';
import { OnboardingProvider, useOnboarding } from '@/providers/onboarding-provider';
import { RemoteConfigProvider } from '@/providers/remote-config-provider';
import { SavedSearchesProvider } from '@/providers/saved-searches-provider';
import { ThemeProvider } from '@/providers/theme-provider';
import { recoverCapture } from '@/services/camera';
import { screenFor } from '@/lib/pending-capture';
import { useThemeColors } from '@/theme/use-theme-colors';

// App-wide error fallback (F1) — expo-router renders this when a route subtree throws.
export { ErrorBoundary } from '@/components/error-boundary';

// Anchor the app on the tab navigator. Without this, Expo Router picks the first
// route group alphabetically as the initial route, opening a modal on launch.
export const unstable_settings = {
  initialRouteName: '(tabs)',
};

void SplashScreen.preventAutoHideAsync();

// Keep the native splash up until (a) the persisted Better Auth session is
// restored and (b) the onboarding flag has been read — so the app never flashes a
// signed-out state or the home screen before onboarding is decided (B4 / §2.6.7).
/** App-wide gate for the maintenance kill switch — see `maintenance-provider.tsx`.
 * Renders below `SessionGate` (splash already hidden) so it fully replaces the
 * stack rather than flashing the app underneath first. */
function MaintenanceGate({ children }: { children: ReactNode }) {
  const { isMaintenanceMode, clearMaintenance } = useMaintenance();
  const { retry, retrying } = useErrorRetry(clearMaintenance);
  if (!isMaintenanceMode) return <UpdateGate>{children}</UpdateGate>;
  return <ErrorView kind="maintenance" variant="full" onRetry={retry} retrying={retrying} />;
}

function SessionGate({ children }: { children: ReactNode }) {
  const { initializing } = useAuth();
  const { status } = useOnboarding();
  const ready = !initializing && status !== 'loading';
  useEffect(() => {
    // Fast path: if state resolves before the JS splash ever mounts, hide the
    // native splash here. Otherwise AnimatedSplash hides it on first layout.
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return <AnimatedSplash />;
  return <>{children}</>;
}

function RootStack() {
  const colors = useThemeColors();
  const router = useRouter();
  const { status } = useOnboarding();
  const { isAuthenticated, recoveryPending } = useAuth();
  const hasSeenOnboarding = status === 'seen';
  // Strict flow: Onboarding (if not seen) → Auth (if not signed in) → Main app.
  // Exactly one Protected branch is active at a time; when its guard flips
  // (onboarding finished / OTP verified / signed out) Expo Router redirects.
  const showOnboarding = !hasSeenOnboarding;
  const showAuth = hasSeenOnboarding && !isAuthenticated;
  const showApp = hasSeenOnboarding && isAuthenticated;

  // After a recovery OTP is verified, `verifyOtp` mints a session (see
  // `auth-service.ts`) — which swaps us into the app group. Redirect that
  // (authenticated) user to set a new password instead of dropping them on the
  // home tab. Cleared by the reset screen.
  useEffect(() => {
    if (showApp && recoveryPending) router.replace('/reset-password');
  }, [showApp, recoveryPending, router]);

  // S6.4: the role chosen at the end of onboarding opens its first screen, once, when the person first reaches the app. It is read
  // destructively, so a later sign-in (or a reload) never repeats it; the ref keeps a strict-mode double effect from losing it.
  const firstScreenHandled = useRef(false);
  useEffect(() => {
    if (!showApp || recoveryPending || firstScreenHandled.current) return;
    firstScreenHandled.current = true;
    void takeOnboardingIntent().then((intent) => {
      if (!intent) return;
      const target = firstScreenFor(intent);
      if (target === '/search') router.navigate(target);
      else router.push(target);
    });
  }, [showApp, recoveryPending, router]);

  // Android killed the app while the camera was open: go back to the screen that asked, which takes the photo.
  const captureHandled = useRef(false);
  useEffect(() => {
    if (!showApp || recoveryPending || captureHandled.current) return;
    captureHandled.current = true;
    void recoverCapture().then((target) => {
      if (target) router.push(screenFor(target) as Href);
    });
  }, [showApp, recoveryPending, router]);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.neutral.bg },
      }}
    >
      <Stack.Protected guard={showOnboarding}>
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false, animation: 'fade' }} />
      </Stack.Protected>

      {/* Unauthenticated users are confined to the (auth) group. */}
      <Stack.Protected guard={showAuth}>
        <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
        {/* Google OAuth deep-link fallback landing spot — see auth-callback.tsx. */}
        <Stack.Screen name="auth-callback" options={{ animation: 'fade' }} />
      </Stack.Protected>

      {/* Signed-in app surface. */}
      <Stack.Protected guard={showApp}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="reset-password" options={{ gestureEnabled: false }} />
        <Stack.Screen name="profile" />
        {/* S3.6: the lister's area (My listings, the wizard, verification, the phone gate). `owner/*` only redirects here. */}
        <Stack.Screen name="my-listings/index" />
        <Stack.Screen name="my-listings/new" options={{ gestureEnabled: false }} />
        <Stack.Screen name="my-listings/[id]/index" />
        <Stack.Screen name="my-listings/[id]/edit" options={{ gestureEnabled: false }} />
        <Stack.Screen name="my-listings/[id]/renew" />
        <Stack.Screen name="orders/index" />
        <Stack.Screen name="orders/[id]" />
        <Stack.Screen name="verification/index" />
        <Stack.Screen name="verification/[kind]" />
        <Stack.Screen name="verify-phone" />
        <Stack.Screen name="owner/index" />
        <Stack.Screen name="owner/[id]" />
        <Stack.Screen name="owner/new" />
        <Stack.Screen name="listing/[id]" />
        <Stack.Screen name="inbox/[id]" />
        <Stack.Screen name="offers/index" />
        <Stack.Screen name="offers/[id]" />
        <Stack.Screen name="viewings/index" />
        <Stack.Screen name="viewings/[id]" />
        <Stack.Screen name="map" />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="saved-searches" />
        <Stack.Screen name="legal" />
        <Stack.Screen name="about" />
        <Stack.Screen name="notification-settings" />
        <Stack.Screen name="contact-settings" />
        {/* S6.4: Plan & billing, Invoices and the agency page. */}
        <Stack.Screen name="plan" />
        <Stack.Screen name="invoices" />
        <Stack.Screen name="become-agency" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Explicit — this version of the library defaults both to `false`, which reverts the
          app's edge-to-edge status/navigation bars to opaque the moment this provider mounts. */}
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
      <SafeAreaProvider>
        <ThemeProvider>
          <LocaleProvider>
            <NetworkProvider>
            <MaintenanceProvider>
            <AuthProvider>
            <RemoteConfigProvider>
          <OnboardingProvider>
          <ListingsProvider>
            <FavoritesProvider>
                <SavedSearchesProvider>
                  <NotificationsProvider>
                   <InboxProvider>
                    <SessionGate>
                    <MaintenanceGate>
                    <RootStack />
                    </MaintenanceGate>
                    <NetworkBanner />
                    </SessionGate>
                   </InboxProvider>
                  </NotificationsProvider>
                </SavedSearchesProvider>
            </FavoritesProvider>
          </ListingsProvider>
          </OnboardingProvider>
            </RemoteConfigProvider>
            </AuthProvider>
            </MaintenanceProvider>
            </NetworkProvider>
          </LocaleProvider>
        </ThemeProvider>
      </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
