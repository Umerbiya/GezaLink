'use client';

import { create } from 'zustand';

/**
 * Lightweight client mirror of the auth state, kept in sync by AuthSyncListener
 * and the auth modal. Used by `useGatedAction` to decide synchronously whether
 * to run a high-intent action or intercept it with the auth modal.
 */
interface AuthStore {
  userId: string | null;
  ready: boolean;
  setUser: (id: string | null) => void;
}

export const useAuthStore = create<AuthStore>((set) => ({
  userId: null,
  ready: false,
  setUser: (id) => set({ userId: id, ready: true }),
}));
