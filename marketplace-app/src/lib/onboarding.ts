import AsyncStorage from '@react-native-async-storage/async-storage';

import { storageKeys } from '@/config/app-config';
import { isOnboardingIntent, type OnboardingIntent } from '@/lib/onboarding-intent';

/**
 * First-time onboarding persistence.
 *
 * A single boolean (`hasSeenOnboarding`) lives in AsyncStorage under
 * {@link storageKeys.onboardingSeen}. The root layout reads it on launch to
 * decide whether to show the onboarding flow or go straight to the app, and the
 * onboarding screen writes it once when the user finishes or skips.
 *
 * We store the string `'true'` (not JSON) to mirror the web `localStorage`
 * convention used elsewhere in this app. Any non-null value is treated as seen.
 */

let cached: boolean | null = null;

/** True once the user has completed or skipped onboarding. Reads persist across launches. */
export async function getHasSeenOnboarding(): Promise<boolean> {
  if (cached !== null) return cached;
  try {
    const value = await AsyncStorage.getItem(storageKeys.onboardingSeen);
    cached = value === 'true';
    return cached;
  } catch {
    // Storage unavailable — fail open to the app rather than trapping the user
    // in onboarding on every launch. (Better UX than a hard block.)
    cached = true;
    return cached;
  }
}

/** Persist that onboarding has been seen. Idempotent. */
export async function setHasSeenOnboarding(): Promise<void> {
  cached = true;
  try {
    await AsyncStorage.setItem(storageKeys.onboardingSeen, 'true');
  } catch {
    // Non-fatal: the in-memory cache still short-circuits this session.
  }
}

/**
 * The role chosen at the end of onboarding (S6.4). Written when onboarding finishes and read once, after sign-in, to open the first screen:
 * the person signs in before they reach the app, so the choice has to outlive the auth flow (and an app restart in the middle of it).
 */
export async function saveOnboardingIntent(intent: OnboardingIntent | null): Promise<void> {
  try {
    if (intent) await AsyncStorage.setItem(storageKeys.onboardingIntent, intent);
    else await AsyncStorage.removeItem(storageKeys.onboardingIntent);
  } catch {
    // Non-fatal: the person lands on Home instead of the chosen screen.
  }
}

/** The stored choice, removed as it is read, so it opens a screen once and never again (a later sign-in is not a first run). */
export async function takeOnboardingIntent(): Promise<OnboardingIntent | null> {
  try {
    const value = await AsyncStorage.getItem(storageKeys.onboardingIntent);
    if (value !== null) await AsyncStorage.removeItem(storageKeys.onboardingIntent);
    return isOnboardingIntent(value) ? value : null;
  } catch {
    return null;
  }
}
