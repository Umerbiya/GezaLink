import AsyncStorage from '@react-native-async-storage/async-storage';

import { storageKeys } from '@/config/app-config';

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

/** Clear the flag so onboarding shows again — handy for dev/QA and "reset app" flows. */
export async function resetOnboarding(): Promise<void> {
  cached = null;
  try {
    await AsyncStorage.removeItem(storageKeys.onboardingSeen);
  } catch {
    // ignore
  }
}
