'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { authClient } from '@Gezalink/auth/client';

/**
 * Idle-session policy (pr.web-portal §6.7): sign the user out after a fixed
 * window of no interaction. The session cookie is refreshed on use (Better Auth's
 * `updateAge`), so token freshness alone never expires a walked-away session —
 * this timer is what enforces the idle bound. That was true of Supabase's silent
 * token refresh too; the mechanism changed, the reason this timer exists did not.
 *
 * Activity (pointer/key/scroll/visibility) resets the timer. On expiry we sign
 * out and route to /auth/login. Renders nothing.
 */
const IDLE_LIMIT_MS = 12 * 60 * 60 * 1000; // 12 hours

export function IdleTimeout() {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const signOutIdle = async () => {
      await authClient.signOut().catch(() => undefined);
      router.replace('/auth/login?error=idle');
    };

    const reset = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void signOutIdle(), IDLE_LIMIT_MS);
    };

    const windowEvents: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll'];
    windowEvents.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    // visibilitychange is a document event (tab re-focus counts as activity).
    document.addEventListener('visibilitychange', reset);
    reset();

    return () => {
      if (timer.current) clearTimeout(timer.current);
      windowEvents.forEach((e) => window.removeEventListener(e, reset));
      document.removeEventListener('visibilitychange', reset);
    };
  }, [router]);

  return null;
}
