import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

import { getHasSeenOnboarding, saveOnboardingIntent, setHasSeenOnboarding } from '@/lib/onboarding';
import type { OnboardingIntent } from '@/lib/onboarding-intent';

/**
 * Onboarding gate state.
 * - `loading` — still reading the persisted flag; the root layout holds the splash.
 * - `unseen`  — first-time user; route them to the onboarding flow.
 * - `seen`    — bypass onboarding, go straight to the app.
 */
export type OnboardingStatus = 'loading' | 'unseen' | 'seen';

interface OnboardingContextValue {
  status: OnboardingStatus;
  /**
   * Persist the flag and flip the gate to `seen` (drives the redirect to the app). `intent` is the role chosen on the last step (S6.4); it is
   * stored first, so it is there when the gate flips and the sign-in screens take over.
   */
  complete: (intent?: OnboardingIntent | null) => Promise<void>;
}

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

/**
 * Owns the first-time-onboarding decision. Restores `hasSeenOnboarding` from
 * AsyncStorage on boot (kept in `loading` until known so the app never flashes
 * the home screen), and exposes `complete()` for the onboarding screen to mark
 * it done. The root layout consumes `status` to hold the splash and to drive
 * the `Stack.Protected` guards that redirect between onboarding and the app.
 */
export function OnboardingProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<OnboardingStatus>('loading');

  useEffect(() => {
    void (async () => {
      const seen = await getHasSeenOnboarding();
      setStatus(seen ? 'seen' : 'unseen');
    })();
  }, []);

  const complete = useCallback(async (intent?: OnboardingIntent | null) => {
    await saveOnboardingIntent(intent ?? null);
    // Flip the gate so the redirect to the app is instant; the flag's own
    // persistence happens in the background (the in-memory cache already reflects it).
    setStatus('seen');
    await setHasSeenOnboarding();
  }, []);

  return (
    <OnboardingContext.Provider value={{ status, complete }}>{children}</OnboardingContext.Provider>
  );
}

export function useOnboarding(): OnboardingContextValue {
  const ctx = useContext(OnboardingContext);
  if (!ctx) throw new Error('useOnboarding must be used within an OnboardingProvider');
  return ctx;
}
