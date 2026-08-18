'use client';

import { create } from 'zustand';

/** Which view the auth modal opens on. */
export type AuthModalMode = 'signin' | 'register' | 'forgot' | 'complete';

/**
 * State for the gated-conversion auth modal. Holds the pending action captured
 * at intercept time so it can be replayed verbatim after successful auth
 * (§4 intent-capture → auth → replay). The action is an in-memory closure —
 * our auth is a modal (no navigation), so no sessionStorage round-trip is needed.
 * `mode` lets callers open a specific view (e.g. `complete` after a Google
 * redirect, or `forgot` from a deep link).
 */
interface AuthModalStore {
  open: boolean;
  reason: string | null;
  mode: AuthModalMode;
  pendingAction: (() => void) | null;
  openModal: (opts?: { reason?: string; onSuccess?: () => void; mode?: AuthModalMode }) => void;
  close: () => void;
  runPending: () => void;
}

export const useAuthModalStore = create<AuthModalStore>((set, get) => ({
  open: false,
  reason: null,
  mode: 'signin',
  pendingAction: null,
  openModal: (opts) =>
    set({
      open: true,
      reason: opts?.reason ?? null,
      mode: opts?.mode ?? 'signin',
      pendingAction: opts?.onSuccess ?? null,
    }),
  close: () => set({ open: false }),
  runPending: () => {
    const action = get().pendingAction;
    set({ pendingAction: null });
    action?.();
  },
}));
