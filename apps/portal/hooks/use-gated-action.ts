'use client';

import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';

/**
 * Wraps a high-intent action behind auth. If the user is signed in the action
 * runs immediately; otherwise it's captured and the auth modal opens, replaying
 * the exact action on successful auth (§4).
 *
 * Waits for the client auth state to be `ready` (resolved by AuthSyncListener,
 * a cookie read — no network) before deciding, so a signed-in user who clicks
 * during the brief hydration window is never wrongly shown the sign-in modal.
 */
export function useGatedAction() {
  const openModal = useAuthModalStore((s) => s.openModal);

  return (action: () => void, opts?: { reason?: string }) => {
    const decide = () => {
      if (useAuthStore.getState().userId) action();
      else openModal({ reason: opts?.reason, onSuccess: action });
    };

    if (useAuthStore.getState().ready) {
      decide();
      return;
    }

    // Not resolved yet — decide once the listener reports ready. A safety timer
    // guarantees the action still fires if readiness never arrives.
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      unsub();
      clearTimeout(timer);
      decide();
    };
    const unsub = useAuthStore.subscribe((s) => {
      if (s.ready) run();
    });
    const timer = setTimeout(run, 2000);
  };
}
