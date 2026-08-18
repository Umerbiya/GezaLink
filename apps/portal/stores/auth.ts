'use client';

import { create } from 'zustand';

/**
 * Lightweight client mirror of the auth state, kept in sync by AuthSyncListener
 * (which validates against the server — the source of truth) and the auth modal.
 * `userId` drives `useGatedAction`; `hasProfile` distinguishes a usable tenant
 * account from an authenticated-but-incomplete one (e.g. Google without a phone).
 */
interface AuthStore {
  userId: string | null;
  hasProfile: boolean;
  ready: boolean;
  setUser: (id: string | null, hasProfile?: boolean) => void;
}

export const useAuthStore = create<AuthStore>((set) => ({
  userId: null,
  hasProfile: false,
  ready: false,
  setUser: (id, hasProfile = false) => set({ userId: id, hasProfile: id ? hasProfile : false, ready: true }),
}));
