import { Stack } from 'expo-router';

import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * Auth flow stack. Reachable only while the user has seen onboarding but is not
 * yet signed in (guarded in the root layout). All screens resolve to top-level
 * paths (`/sign-in`, `/verify-otp`, …) because `(auth)` is a route group.
 */
export default function AuthLayout() {
  const colors = useThemeColors();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.neutral.bg },
      }}
    >
      <Stack.Screen name="sign-in" />
      <Stack.Screen name="verify-otp" />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="reset-password" />
    </Stack>
  );
}
