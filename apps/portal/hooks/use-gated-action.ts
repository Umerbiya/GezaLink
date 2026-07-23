'use client';

import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';

/**
 * Wraps a high-intent action behind auth. If the user is signed in the action
 * runs immediately; otherwise it's captured and the auth modal opens, replaying
 * the exact action on successful auth (§4).
 */
export function useGatedAction() {
  const userId = useAuthStore((s) => s.userId);
  const openModal = useAuthModalStore((s) => s.openModal);

  return (action: () => void, opts?: { reason?: string }) => {
    if (userId) action();
    else openModal({ reason: opts?.reason, onSuccess: action });
  };
}
