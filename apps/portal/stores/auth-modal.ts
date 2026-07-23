'use client';

import { create } from 'zustand';

/**
 * State for the gated-conversion auth modal. Holds the pending action captured
 * at intercept time so it can be replayed verbatim after successful auth
 * (§4 intent-capture → auth → replay). The action is an in-memory closure —
 * our auth is a modal (no navigation), so no sessionStorage round-trip is needed.
 */
interface AuthModalStore {
  open: boolean;
  reason: string | null;
  pendingAction: (() => void) | null;
  openModal: (opts?: { reason?: string; onSuccess?: () => void }) => void;
  close: () => void;
  runPending: () => void;
}

export const useAuthModalStore = create<AuthModalStore>((set, get) => ({
  open: false,
  reason: null,
  pendingAction: null,
  openModal: (opts) =>
    set({ open: true, reason: opts?.reason ?? null, pendingAction: opts?.onSuccess ?? null }),
  close: () => set({ open: false }),
  runPending: () => {
    const action = get().pendingAction;
    set({ pendingAction: null });
    action?.();
  },
}));
