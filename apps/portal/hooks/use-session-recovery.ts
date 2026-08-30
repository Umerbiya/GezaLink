'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { isUnauthenticated } from '@Gezalink/api/public/session-errors';
import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';

/**
 * Session-drift recovery (auth plan Phase 6).
 *
 * `useGatedAction` only reads the *client* auth store, so a session that expired
 * or was cleared in another tab still looks signed-in: the action runs, the
 * server rejects it with `UNAUTHENTICATED`, and the user sees a dead error.
 *
 * Wrap the result of any gated server action in `recover(res, retry)`:
 *   • not a session failure → returns false, caller handles its own error;
 *   • session failure → corrects the stale client store, re-opens the auth modal
 *     in sign-in mode with `retry` as the replay closure, and returns true so the
 *     caller stops (no error message — the modal *is* the response).
 */
export function useSessionRecovery() {
  const t = useTranslations('auth');
  const openModal = useAuthModalStore((s) => s.openModal);
  const setUser = useAuthStore((s) => s.setUser);

  return useCallback(
    (result: unknown, retry: () => void, reason?: string): boolean => {
      if (!isUnauthenticated(result)) return false;

      // The store said "signed in" but the server disagrees — the server wins.
      setUser(null);
      openModal({ reason: reason ?? t('sessionExpired'), mode: 'signin', onSuccess: retry });
      return true;
    },
    [t, openModal, setUser],
  );
}
